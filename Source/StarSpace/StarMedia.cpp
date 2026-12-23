#include "StarMedia.h"

#include "StarFileDialog.h"
#include "StarTools.h"
#include "StarVideo.h"

#include "Async/ParallelFor.h"
#include "CanvasItem.h"
#include "CanvasTypes.h"
#include "Containers/Array.h"
#include "Engine/Canvas.h"
#include "Engine/World.h"
#include "HAL/CriticalSection.h"
#include "HAL/Event.h"
#include "HAL/PlatformProcess.h"
#include "HAL/Runnable.h"
#include "HAL/RunnableThread.h"
#include "ImageCore.h"
#include "ImageUtils.h"
#include "Kismet/KismetRenderingLibrary.h"
#include "Math/RandomStream.h"
#include "Misc/Paths.h"
#include "Misc/ScopeLock.h"
#include "RHI.h"
#include "RenderUtils.h"
#include "Templates/SharedPointer.h"
#include "Templates/TypeHash.h"
#include "TextureResource.h"
#include "UObject/Package.h"

#include <atomic>
#include <string>

DEFINE_LOG_CATEGORY_STATIC(LogStarMedia, Log, All);

namespace StarMediaPrivate
{
	constexpr int32 PictureWidth = StarVideoReader::Width;
	constexpr int32 PictureHeight = StarVideoReader::Height;
	constexpr int64 FrameBytes = StarVideoReader::FrameBytes;
	constexpr int32 FramesPerStream = 6;
	constexpr int32 MaxArtworkSize = 4096;
	constexpr int32 MaxLogoSize = 1920;

	struct FVideoFrame
	{
		TArray64<uint8> Pixels;
		int64 Index = 0;
	};
	using FVideoFramePtr = TSharedPtr<FVideoFrame, ESPMode::ThreadSafe>;

	/**
	 * Fixed set of frame buffers shared by the decoder, game and render threads.
	 * Pending texture uploads hold a reference, so it can outlive its stream.
	 */
	class FFrameQueue
	{
	public:
		FFrameQueue()
		{
			for (int32 Slot = 0; Slot < FramesPerStream; ++Slot)
			{
				FVideoFramePtr Frame = MakeShared<FVideoFrame, ESPMode::ThreadSafe>();
				Frame->Pixels.SetNumUninitialized(FrameBytes);
				Free.Add(MoveTemp(Frame));
			}
		}

		FVideoFramePtr TakeFree()
		{
			FScopeLock Lock(&Mutex);
			return Free.Num() > 0 ? Free.Pop() : FVideoFramePtr();
		}

		void WaitForFree()
		{
			FreeEvent->Wait(50);
		}

		void Recycle(const FVideoFramePtr& Frame)
		{
			{
				FScopeLock Lock(&Mutex);
				Free.Add(Frame);
			}
			FreeEvent->Trigger();
		}

		void Publish(const FVideoFramePtr& Frame)
		{
			FScopeLock Lock(&Mutex);
			Ready.Add(Frame);
		}

		/** Newest decoded frame whose index is not past DueIndex. Older ones are recycled. */
		FVideoFramePtr TakeDue(int64 DueIndex)
		{
			FVideoFramePtr Newest;
			bool bRecycled = false;
			{
				FScopeLock Lock(&Mutex);
				while (Ready.Num() > 0 && Ready[0]->Index <= DueIndex)
				{
					if (Newest.IsValid())
					{
						Free.Add(Newest);
						bRecycled = true;
					}
					Newest = Ready[0];
					Ready.RemoveAt(0);
				}
			}
			if (bRecycled)
			{
				FreeEvent->Trigger();
			}
			return Newest;
		}

		bool HasReady() const
		{
			FScopeLock Lock(&Mutex);
			return Ready.Num() > 0;
		}

		void SetRate(double Value)
		{
			FScopeLock Lock(&Mutex);
			Rate = Value;
		}

		double GetRate() const
		{
			FScopeLock Lock(&Mutex);
			return Rate;
		}

		void Fail(const FString& Reason)
		{
			FScopeLock Lock(&Mutex);
			Error = Reason;
		}

		/** Returns each failure once. */
		bool TakeError(FString& OutReason)
		{
			FScopeLock Lock(&Mutex);
			OutReason = MoveTemp(Error);
			Error.Reset();
			return !OutReason.IsEmpty();
		}

	private:
		mutable FCriticalSection Mutex;
		FEventRef FreeEvent{EEventMode::AutoReset};
		TArray<FVideoFramePtr> Free;
		TArray<FVideoFramePtr> Ready;
		double Rate = 30.0;
		FString Error;
	};
	using FFrameQueueRef = TSharedRef<FFrameQueue, ESPMode::ThreadSafe>;

	/** Uploads premultiplied pixels with a full mip chain, so large images stay clean when drawn small. */
	UTexture2D* CreateImageTexture(TArray64<FColor> Pixels, int32 Width, int32 Height, int32 MaxSize)
	{
		ParallelFor(Height, [&Pixels, Width](int32 Row)
		{
			FColor* Line = Pixels.GetData() + int64(Row) * Width;
			for (int32 Column = 0; Column < Width; ++Column)
			{
				const uint8 Alpha = Line[Column].A;
				if (Alpha == 255)
				{
					continue;
				}
				FLinearColor Linear(Line[Column]);
				Linear.R *= Linear.A;
				Linear.G *= Linear.A;
				Linear.B *= Linear.A;
				Line[Column] = Linear.ToFColor(true);
				Line[Column].A = Alpha;
			}
		});

		const auto Halve = [&Pixels, &Width, &Height]()
		{
			const int32 HalfWidth = FMath::Max(1, Width / 2);
			const int32 HalfHeight = FMath::Max(1, Height / 2);
			TArray64<FColor> Half;
			Half.SetNumUninitialized(int64(HalfWidth) * HalfHeight);
			ParallelFor(HalfHeight, [&Pixels, &Half, Width, Height, HalfWidth](int32 Row)
			{
				const FColor* LineA = Pixels.GetData() + int64(FMath::Min(Row * 2, Height - 1)) * Width;
				const FColor* LineB = Pixels.GetData() + int64(FMath::Min(Row * 2 + 1, Height - 1)) * Width;
				FColor* Output = Half.GetData() + int64(Row) * HalfWidth;
				for (int32 Column = 0; Column < HalfWidth; ++Column)
				{
					const int32 Left = FMath::Min(Column * 2, Width - 1);
					const int32 Right = FMath::Min(Column * 2 + 1, Width - 1);
					const FLinearColor Sum = FLinearColor(LineA[Left]) + FLinearColor(LineA[Right])
						+ FLinearColor(LineB[Left]) + FLinearColor(LineB[Right]);
					Output[Column] = (Sum * 0.25f).ToFColor(true);
				}
			});
			Pixels = MoveTemp(Half);
			Width = HalfWidth;
			Height = HalfHeight;
		};

		while (FMath::Max(Width, Height) > MaxSize)
		{
			Halve();
		}

		UTexture2D* Result = UTexture2D::CreateTransient(Width, Height, PF_B8G8R8A8);
		if (!Result)
		{
			return nullptr;
		}
		Result->SRGB = true;
		Result->NeverStream = true;
		Result->LODGroup = TEXTUREGROUP_UI;
		Result->Filter = TF_Trilinear;
		Result->AddressX = TA_Clamp;
		Result->AddressY = TA_Clamp;

		FTexturePlatformData* PlatformData = Result->GetPlatformData();
		void* TopData = PlatformData->Mips[0].BulkData.Lock(LOCK_READ_WRITE);
		FMemory::Memcpy(TopData, Pixels.GetData(), Pixels.Num() * sizeof(FColor));
		PlatformData->Mips[0].BulkData.Unlock();

		while (Width > 1 || Height > 1)
		{
			Halve();
			FTexture2DMipMap* Mip = new FTexture2DMipMap();
			Mip->SizeX = Width;
			Mip->SizeY = Height;
			Mip->SizeZ = 1;
			PlatformData->Mips.Add(Mip);
			const int64 MipBytes = Pixels.Num() * sizeof(FColor);
			Mip->BulkData.Lock(LOCK_READ_WRITE);
			void* MipData = Mip->BulkData.Realloc(MipBytes);
			FMemory::Memcpy(MipData, Pixels.GetData(), MipBytes);
			Mip->BulkData.Unlock();
		}
		Result->UpdateResource();
		return Result;
	}

	UTexture2D* LoadImageTexture(const FString& Path, int32 MaxSize)
	{
		FImage Image;
		if (!FImageUtils::LoadImage(*Path, Image) || Image.SizeX <= 0 || Image.SizeY <= 0)
		{
			return nullptr;
		}
		Image.ChangeFormat(ERawImageFormat::BGRA8, EGammaSpace::sRGB);
		const TArrayView64<FColor> Source = Image.AsBGRA8();
		TArray64<FColor> Pixels;
		Pixels.Append(Source.GetData(), int64(Image.SizeX) * Image.SizeY);
		return CreateImageTexture(MoveTemp(Pixels), Image.SizeX, Image.SizeY, MaxSize);
	}

	UTexture2D* CreateGlowTexture()
	{
		constexpr int32 Size = 128;
		TArray64<FColor> Pixels;
		Pixels.SetNumUninitialized(int64(Size) * Size);
		for (int32 Row = 0; Row < Size; ++Row)
		{
			for (int32 Column = 0; Column < Size; ++Column)
			{
				const float X = (float(Column) + 0.5f) / float(Size) * 2.0f - 1.0f;
				const float Y = (float(Row) + 0.5f) / float(Size) * 2.0f - 1.0f;
				const float Radius = FMath::Sqrt(X * X + Y * Y);
				const float Edge = FMath::Square(FMath::Clamp(1.0f - Radius, 0.0f, 1.0f));
				const float Core = FMath::Exp(-Radius * Radius * 90.0f);
				const float Halo = 0.22f * FMath::Exp(-Radius * Radius * 9.0f);
				const float Light = FMath::Clamp((Core + Halo) * FMath::Min(1.0f, Edge * 4.0f), 0.0f, 1.0f);
				Pixels[int64(Row) * Size + Column] = FLinearColor(Light, Light, Light, 1.0f).ToFColor(true);
			}
		}
		return CreateImageTexture(MoveTemp(Pixels), Size, Size, Size);
	}

	UTexture2D* CreateVideoTexture()
	{
		UTexture2D* Result = UTexture2D::CreateTransient(PictureWidth, PictureHeight, PF_B8G8R8A8);
		if (!Result)
		{
			return nullptr;
		}
		Result->SRGB = true;
		Result->NeverStream = true;
		Result->LODGroup = TEXTUREGROUP_UI;
		Result->Filter = TF_Bilinear;
		FTexture2DMipMap& Mip = Result->GetPlatformData()->Mips[0];
		void* Data = Mip.BulkData.Lock(LOCK_READ_WRITE);
		FMemory::Memzero(Data, FrameBytes);
		Mip.BulkData.Unlock();
		Result->UpdateResource();
		return Result;
	}

	/** Every tile is either premultiplied alpha or additive, which keeps the target's alpha at 1. */
	void DrawTile(UCanvas* Canvas, const UTexture2D* Source, const FVector2D& Position, const FVector2D& Size,
		const FVector2D& UV0, const FVector2D& UV1, const FLinearColor& Tint, ESimpleElementBlendMode Blend)
	{
		const FTextureResource* Resource = Source ? Source->GetResource() : nullptr;
		if (!Resource)
		{
			return;
		}
		FCanvasTileItem Item(Position, Resource, Size, UV0, UV1, Tint);
		Item.BlendMode = Blend;
		Canvas->DrawItem(Item);
	}

	void DrawGlow(UCanvas* Canvas, const UTexture2D* Source, const FVector2D& Center, const FVector2D& Size,
		const FLinearColor& Tint)
	{
		DrawTile(Canvas, Source, Center - Size * 0.5, Size, FVector2D(0.0, 0.0), FVector2D(1.0, 1.0),
			FLinearColor(Tint.R, Tint.G, Tint.B, 1.0f), SE_BLEND_Additive);
	}

	/** Adds a quad whose left and right edges can have different heights. */
	void AddBand(TArray<FCanvasUVTri>& Triangles, double Left, double Right, double TopLeft, double TopRight,
		double BottomLeft, double BottomRight, const FLinearColor& Top, const FLinearColor& Bottom)
	{
		FCanvasUVTri First;
		First.V0_Pos = FVector2D(Left, TopLeft);
		First.V1_Pos = FVector2D(Right, TopRight);
		First.V2_Pos = FVector2D(Left, BottomLeft);
		First.V0_UV = First.V1_UV = First.V2_UV = FVector2D(0.5, 0.5);
		First.V0_Color = Top;
		First.V1_Color = Top;
		First.V2_Color = Bottom;
		Triangles.Add(First);

		FCanvasUVTri Second;
		Second.V0_Pos = FVector2D(Right, TopRight);
		Second.V1_Pos = FVector2D(Right, BottomRight);
		Second.V2_Pos = FVector2D(Left, BottomLeft);
		Second.V0_UV = Second.V1_UV = Second.V2_UV = FVector2D(0.5, 0.5);
		Second.V0_Color = Top;
		Second.V1_Color = Bottom;
		Second.V2_Color = Bottom;
		Triangles.Add(Second);
	}

	void DrawBands(UCanvas* Canvas, const TArray<FCanvasUVTri>& Triangles, ESimpleElementBlendMode Blend)
	{
		FCanvasTriangleItem Item(Triangles, GWhiteTexture);
		Item.BlendMode = Blend;
		Canvas->DrawItem(Item);
	}

	double WaveHeight(double X, double Time, double Depth, int32 Layer)
	{
		const double Phase = Layer * 1.91;
		const double Scale = FMath::Lerp(2.6, 1.0, Depth);
		const double Speed = FMath::Lerp(0.18, 0.5, Depth);
		const double Swell = FMath::Sin(X * 5.2 * Scale + Time * Speed + Phase);
		const double Chop = FMath::Sin(X * 13.7 * Scale - Time * Speed * 1.6 + Phase * 2.3);
		const double Peak = FMath::Pow(0.5 + 0.5 * FMath::Sin(X * 8.1 * Scale + Time * Speed * 1.3 + Phase * 0.7), 5.0);
		return 0.55 * Swell + 0.16 * Chop + 1.15 * Peak;
	}
}

/** Decodes one file on a worker thread. */
class FStarVideoStream final : public FRunnable
{
public:
	explicit FStarVideoStream(const FString& InPath)
		: Name(FPaths::GetCleanFilename(InPath))
		, Path(TCHAR_TO_UTF8(*InPath))
		, Queue(MakeShared<StarMediaPrivate::FFrameQueue, ESPMode::ThreadSafe>())
	{
	}

	virtual ~FStarVideoStream() override
	{
		if (Thread)
		{
			Thread->Kill(true);
			delete Thread;
		}
	}

	bool Start()
	{
		Thread = FRunnableThread::Create(this, TEXT("StarVideoDecoder"), 0, TPri_AboveNormal);
		return Thread != nullptr;
	}

	virtual void Stop() override
	{
		bStopRequested = true;
		Reader.Stop();
	}

	virtual uint32 Run() override
	{
		using namespace StarMediaPrivate;

		StarFrameRate Rate;
		if (!Reader.Open(Path, Rate))
		{
			Fail();
			return 0;
		}
		Queue->SetRate(Rate.PerSecond());

		int64 NextIndex = 0;
		while (!bStopRequested)
		{
			const FVideoFramePtr Frame = Queue->TakeFree();
			if (!Frame.IsValid())
			{
				Queue->WaitForFree();
				continue;
			}
			if (!Reader.Read(Frame->Pixels.GetData()))
			{
				Queue->Recycle(Frame);
				Fail();
				return 0;
			}
			Frame->Index = NextIndex++;
			Queue->Publish(Frame);
		}
		return 0;
	}

	const FString Name;
	double PlayTime = 0.0;
	int64 ShownIndex = -1;

private:
	void Fail()
	{
		std::string Reason = Reader.Error();
		if (Reason.empty())
		{
			return; // stopped on purpose
		}
		UE_LOG(LogStarMedia, Warning, TEXT("%s: %s"), *Name, UTF8_TO_TCHAR(Reason.c_str()));
		const std::string Problem = StarToolsProblem();
		// FFmpeg starts most reasons with the whole path, which would push the reason itself off the screen.
		const std::string Prefix = "file:" + Path + ": ";
		if (!Problem.empty())
		{
			Reason = Problem;
		}
		else if (Reason.compare(0, Prefix.size(), Prefix) == 0)
		{
			Reason.erase(0, Prefix.size());
		}
		Queue->Fail(UTF8_TO_TCHAR(Reason.c_str()));
	}

	const std::string Path;
	StarVideoReader Reader;
	std::atomic<bool> bStopRequested{false};
	FRunnableThread* Thread = nullptr;

public:
	const StarMediaPrivate::FFrameQueueRef Queue;
};

FStarMedia::FStarMedia() = default;

FStarMedia::~FStarMedia()
{
	Shutdown();
}

void FStarMedia::Init(UWorld* World)
{
	using namespace StarMediaPrivate;

	Shutdown();
	WorldRef = World;

	UTextureRenderTarget2D* NewTarget = NewObject<UTextureRenderTarget2D>(GetTransientPackage());
	NewTarget->RenderTargetFormat = RTF_RGBA8_SRGB;
	NewTarget->ClearColor = FLinearColor::Black;
	NewTarget->bAutoGenerateMips = false;
	NewTarget->AddressX = TA_Clamp;
	NewTarget->AddressY = TA_Clamp;
	// Canvas writes linear values and the sRGB format encodes them once.
	NewTarget->TargetGamma = 1.0f;
	NewTarget->InitAutoFormat(PictureWidth, PictureHeight);
	NewTarget->UpdateResourceImmediate(true);
	Target.Reset(NewTarget);

	Glow.Reset(CreateGlowTexture());
	VideoTexture.Reset(CreateVideoTexture());
	Artwork.Reset(LoadImageTexture(
		FPaths::ConvertRelativePathToFull(FPaths::ProjectContentDir() / TEXT("Artwork/Pelagic.png")), MaxArtworkSize));
	LastDirectory = FPlatformProcess::UserDir();
	Render();
}

void FStarMedia::Shutdown()
{
	PendingVideo.Reset();
	CurrentVideo.Reset();
	Logo.Reset();
	VideoTexture.Reset();
	Glow.Reset();
	Artwork.Reset();
	Target.Reset();
	WorldRef.Reset();
	LastError.Reset();
	DemoTime = 0.0;
	bPlaying = true;
}

UTextureRenderTarget2D* FStarMedia::Texture() const
{
	return Target.Get();
}

void FStarMedia::Tick(float DeltaSeconds)
{
	if (!Target.IsValid())
	{
		return;
	}
	// On Mac and Windows a file dialog blocks the game thread. The cap stops playback from jumping when it closes.
	const double Seconds = bPlaying ? FMath::Clamp(double(DeltaSeconds), 0.0, 0.1) : 0.0;

	FString Reason;
	if (PendingVideo.IsValid())
	{
		if (PendingVideo->Queue->HasReady())
		{
			CurrentVideo = MoveTemp(PendingVideo);
		}
		else if (PendingVideo->Queue->TakeError(Reason))
		{
			SetError(FString::Printf(TEXT("Could not play %s: %s"), *PendingVideo->Name, *Reason));
			PendingVideo.Reset();
		}
	}
	if (CurrentVideo.IsValid())
	{
		AdvanceVideo(Seconds);
		if (CurrentVideo->Queue->TakeError(Reason))
		{
			SetError(FString::Printf(TEXT("%s stopped: %s"), *CurrentVideo->Name, *Reason));
		}
	}
	else
	{
		DemoTime += Seconds;
	}
	Render();
}

void FStarMedia::AdvanceVideo(double Seconds)
{
	using namespace StarMediaPrivate;

	if (!VideoTexture.IsValid() || !VideoTexture->GetResource())
	{
		return;
	}
	FStarVideoStream& Stream = *CurrentVideo;
	const double Rate = Stream.Queue->GetRate();
	Stream.PlayTime += Seconds;
	const int64 DueIndex = FMath::FloorToInt64(Stream.PlayTime * Rate + 1.0e-6);

	const FVideoFramePtr Frame = Stream.Queue->TakeDue(DueIndex);
	if (Frame.IsValid())
	{
		Stream.ShownIndex = Frame->Index;
		const FFrameQueueRef FrameQueue = Stream.Queue;
		const FUpdateTextureRegion2D* Region =
			new FUpdateTextureRegion2D(0, 0, 0, 0, uint32(PictureWidth), uint32(PictureHeight));
		VideoTexture->UpdateTextureRegions(0, 1, Region, uint32(PictureWidth) * 4, 4, Frame->Pixels.GetData(),
			[Frame, FrameQueue](uint8*, const FUpdateTextureRegion2D* UsedRegion)
			{
				delete UsedRegion;
				FrameQueue->Recycle(Frame);
			});
	}
	if (DueIndex > Stream.ShownIndex + 1)
	{
		// The decoder is behind. Hold the clock at the next frame so playback slows instead of skipping.
		Stream.PlayTime = double(Stream.ShownIndex + 1) / Rate;
	}
}

void FStarMedia::Render()
{
	using namespace StarMediaPrivate;

	UWorld* World = WorldRef.Get();
	if (!World || !Target.IsValid())
	{
		return;
	}
	UCanvas* Canvas = nullptr;
	FVector2D CanvasSize = FVector2D::ZeroVector;
	FDrawToRenderTargetContext Context;
	UKismetRenderingLibrary::BeginDrawCanvasToRenderTarget(World, Target.Get(), Canvas, CanvasSize, Context);
	if (Canvas && Canvas->Canvas)
	{
		Canvas->Canvas->Clear(FLinearColor::Black);
		if (CurrentVideo.IsValid())
		{
			DrawTile(Canvas, VideoTexture.Get(), FVector2D::ZeroVector, FVector2D(PictureWidth, PictureHeight),
				FVector2D(0.0, 0.0), FVector2D(1.0, 1.0), FLinearColor::White, SE_BLEND_AlphaComposite);
		}
		else
		{
			if (Artwork.IsValid())
			{
				DrawArtwork(Canvas);
			}
			else
			{
				DrawOcean(Canvas);
			}
			DrawGlints(Canvas);
		}
		DrawLogo(Canvas);
	}
	UKismetRenderingLibrary::EndDrawCanvasToRenderTarget(World, Context);
}

void FStarMedia::DrawArtwork(UCanvas* Canvas) const
{
	using namespace StarMediaPrivate;

	// Fill the picture and crop the longer side equally at both ends.
	const double ImageAspect = double(Artwork->GetSizeX()) / double(Artwork->GetSizeY());
	const double PictureAspect = double(PictureWidth) / double(PictureHeight);
	const FVector2D Visible(FMath::Min(1.0, PictureAspect / ImageAspect), FMath::Min(1.0, ImageAspect / PictureAspect));
	const FVector2D UV0 = (FVector2D(1.0, 1.0) - Visible) * 0.5;
	DrawTile(Canvas, Artwork.Get(), FVector2D::ZeroVector, FVector2D(PictureWidth, PictureHeight), UV0, UV0 + Visible,
		FLinearColor::White, SE_BLEND_AlphaComposite);
}

void FStarMedia::DrawGlints(UCanvas* Canvas) const
{
	using namespace StarMediaPrivate;

	constexpr int32 GlintCount = 84;
	for (int32 Index = 0; Index < GlintCount; ++Index)
	{
		FRandomStream Fixed(int32(HashCombineFast(uint32(Index) + 1u, 0x5A17u)));
		const double Lifetime = Fixed.FRandRange(7.0f, 16.0f);
		const double Cycles = DemoTime / Lifetime + Fixed.FRand();
		const double Age = FMath::Frac(Cycles);

		// Each life gets a new place, and it is fully faded out when it moves.
		FRandomStream Life(int32(HashCombineFast(uint32(Index) + 1u, uint32(FMath::FloorToInt64(Cycles)) + 977u)));
		const double StartX = Life.FRand() * PictureWidth;
		const double StartY = Life.FRand() * PictureHeight;
		const double Rise = Life.FRandRange(18.0f, 70.0f);
		const double Sway = Life.FRandRange(6.0f, 26.0f);
		const double SwayPhase = Life.FRand() * UE_DOUBLE_TWO_PI;
		const double TwinkleSpeed = Life.FRandRange(0.8f, 2.2f);
		const float Warmth = Life.FRand();
		const bool bBright = Index % 12 == 0;

		const double Fade = FMath::Square(FMath::Sin(Age * UE_DOUBLE_PI));
		const double Twinkle = 0.62 + 0.38 * FMath::Sin(DemoTime * TwinkleSpeed + SwayPhase);
		const float Light = float(Fade * Twinkle) * (bBright ? 0.85f : Life.FRandRange(0.12f, 0.42f));
		const double Size = bBright ? Life.FRandRange(46.0f, 74.0f) : Life.FRandRange(14.0f, 34.0f);
		const FVector2D Position(
			StartX + Sway * FMath::Sin(Age * UE_DOUBLE_TWO_PI + SwayPhase), StartY - Rise * Age);
		const FLinearColor Tint =
			FMath::Lerp(FLinearColor(0.22f, 0.78f, 1.0f), FLinearColor(0.85f, 0.96f, 1.0f), Warmth) * Light;

		DrawGlow(Canvas, Glow.Get(), Position, FVector2D(Size, Size), Tint);
		if (bBright)
		{
			DrawGlow(Canvas, Glow.Get(), Position, FVector2D(Size * 2.4, Size * 0.12), Tint * 0.6f);
			DrawGlow(Canvas, Glow.Get(), Position, FVector2D(Size * 0.12, Size * 1.7), Tint * 0.45f);
		}
	}
}

void FStarMedia::DrawOcean(UCanvas* Canvas) const
{
	using namespace StarMediaPrivate;

	constexpr int32 Columns = 120;
	constexpr int32 Layers = 7;
	const double Width = PictureWidth;
	const double Height = PictureHeight;

	TArray<FCanvasUVTri> Sky;
	const FLinearColor Zenith(0.002f, 0.004f, 0.018f);
	const FLinearColor Middle(0.006f, 0.022f, 0.070f);
	const FLinearColor Horizon(0.020f, 0.120f, 0.190f);
	AddBand(Sky, 0.0, Width, 0.0, 0.0, Height * 0.26, Height * 0.26, Zenith, Middle);
	AddBand(Sky, 0.0, Width, Height * 0.26, Height * 0.26, Height * 0.5, Height * 0.5, Middle, Horizon);
	AddBand(Sky, 0.0, Width, Height * 0.5, Height * 0.5, Height, Height, Horizon, Zenith);
	DrawBands(Canvas, Sky, SE_BLEND_AlphaComposite);

	FRandomStream Stars(4601);
	for (int32 Index = 0; Index < 150; ++Index)
	{
		const FVector2D Position(Stars.FRand() * Width, FMath::Square(Stars.FRand()) * Height * 0.44);
		const double Phase = Stars.FRand() * UE_DOUBLE_TWO_PI;
		const double Size = Stars.FRandRange(5.0f, 15.0f);
		const float Light = Stars.FRandRange(0.15f, 0.8f) * float(0.75 + 0.25 * FMath::Sin(DemoTime * 1.4 + Phase));
		DrawGlow(Canvas, Glow.Get(), Position, FVector2D(Size, Size), FLinearColor(0.70f, 0.86f, 1.0f) * Light);
	}
	const FVector2D Moon(Width * 0.7, Height * 0.4);
	DrawGlow(Canvas, Glow.Get(), Moon, FVector2D(1500.0, 900.0), FLinearColor(0.05f, 0.30f, 0.42f));

	for (int32 Layer = 0; Layer < Layers; ++Layer)
	{
		const double Depth = double(Layer) / double(Layers - 1);
		const float Near = float(Depth);
		const double BaseY = Height * FMath::Lerp(0.47, 0.93, FMath::Pow(Depth, 1.25));
		const double Amplitude = FMath::Lerp(9.0, 74.0, Depth);
		const double BodyDepth = FMath::Lerp(50.0, 230.0, Depth);
		const double GlowAbove = FMath::Lerp(7.0, 26.0, Depth);
		const double GlowBelow = FMath::Lerp(16.0, 90.0, Depth);

		const FLinearColor Crest = FMath::Lerp(FLinearColor(0.012f, 0.130f, 0.190f), FLinearColor(0.004f, 0.120f, 0.200f), Near);
		const FLinearColor Trough = FMath::Lerp(FLinearColor(0.004f, 0.030f, 0.070f), FLinearColor(0.001f, 0.007f, 0.026f), Near);
		const FLinearColor Clear(0.0f, 0.0f, 0.0f, 0.0f);
		const FLinearColor Dark(0.0f, 0.0f, 0.0f, 1.0f);

		TArray<FCanvasUVTri> Body;
		TArray<FCanvasUVTri> Light;
		Body.Reserve(Columns * 6);
		Light.Reserve(Columns * 4);
		double Left = 0.0;
		double LeftY = BaseY - Amplitude * WaveHeight(0.0, DemoTime, Depth, Layer);
		for (int32 Column = 1; Column <= Columns; ++Column)
		{
			const double Fraction = double(Column) / double(Columns);
			const double Right = Fraction * Width;
			const double RightY = BaseY - Amplitude * WaveHeight(Fraction, DemoTime, Depth, Layer);

			AddBand(Body, Left, Right, LeftY - 1.5, RightY - 1.5, LeftY, RightY, Clear, Crest);
			AddBand(Body, Left, Right, LeftY, RightY, LeftY + BodyDepth, RightY + BodyDepth, Crest, Trough);
			AddBand(Body, Left, Right, LeftY + BodyDepth, RightY + BodyDepth,
				FMath::Max(Height, LeftY + BodyDepth), FMath::Max(Height, RightY + BodyDepth), Trough, Trough);

			// Bands of light travel along each crest. Both edges use the same value to avoid seams.
			const double Travel = 0.5 + 0.5 * FMath::Sin(Fraction * 9.0 - DemoTime * 0.55 + Layer * 1.7);
			const float Shine = FMath::Lerp(0.10f, 0.62f, Near) * float(0.25 + 0.75 * Travel);
			const FLinearColor Rim(0.10f * Shine, 0.88f * Shine, 1.0f * Shine, 1.0f);
			AddBand(Light, Left, Right, LeftY - GlowAbove, RightY - GlowAbove, LeftY, RightY, Dark, Rim);
			AddBand(Light, Left, Right, LeftY, RightY, LeftY + GlowBelow, RightY + GlowBelow, Rim, Dark);

			Left = Right;
			LeftY = RightY;
		}
		DrawBands(Canvas, Body, SE_BLEND_AlphaComposite);
		DrawBands(Canvas, Light, SE_BLEND_Additive);
	}
}

void FStarMedia::DrawLogo(UCanvas* Canvas) const
{
	using namespace StarMediaPrivate;

	if (!Logo.IsValid())
	{
		return;
	}
	const double Width = LogoWidth * PictureWidth;
	const double Height = Width * double(Logo->GetSizeY()) / double(Logo->GetSizeX());
	const FVector2D Size(Width, Height);
	const FVector2D Center(LogoCenter.X * PictureWidth, LogoCenter.Y * PictureHeight);
	DrawTile(Canvas, Logo.Get(), Center - Size * 0.5, Size, FVector2D(0.0, 0.0), FVector2D(1.0, 1.0),
		FLinearColor::White, SE_BLEND_AlphaComposite);
}

void FStarMedia::PickFile(const FString& Title, const TArray<FString>& Extensions, const TCHAR* StartOption,
	bool (FStarMedia::*Load)(const FString& Path), TUniqueFunction<void()> Closed)
{
	if (bPickerOpen)
	{
		return;
	}
	bPickerOpen = true;
	StarFileDialog::Open(Title, LastDirectory, Extensions,
		[Weak = AsWeak(), StartOption, Load, Closed = MoveTemp(Closed)](const FString& Path, const FString& Error)
		{
			if (const TSharedPtr<FStarMedia> Self = Weak.Pin())
			{
				Self->bPickerOpen = false;
				if (!Error.IsEmpty())
				{
					// Only a computer can start the app with an option.
					Self->SetError(PLATFORM_DESKTOP ? FString::Printf(TEXT("%s Start StarSpace with %s"), *Error, StartOption) : Error);
				}
				else if (!Path.IsEmpty())
				{
					Self->LastDirectory = FPaths::GetPath(Path);
					(Self.Get()->*Load)(Path);
				}
			}
			Closed();
		});
}

void FStarMedia::OpenVideo(TUniqueFunction<void()> Closed)
{
	PickFile(TEXT("Choose a video"),
		{TEXT("mp4"), TEXT("mov"), TEXT("m4v"), TEXT("mkv"), TEXT("webm"), TEXT("avi"), TEXT("mpg"), TEXT("mpeg"),
			TEXT("mts"), TEXT("m2ts"), TEXT("ts"), TEXT("wmv"), TEXT("flv"), TEXT("ogv"), TEXT("mxf"), TEXT("gif")},
		TEXT("-StarVideo=/path/to/video"), &FStarMedia::LoadVideo, MoveTemp(Closed));
}

void FStarMedia::OpenLogo(TUniqueFunction<void()> Closed)
{
	PickFile(TEXT("Choose a logo"), {TEXT("png"), TEXT("jpg"), TEXT("jpeg")},
		TEXT("-StarLogo=/path/to/logo"), &FStarMedia::LoadLogo, MoveTemp(Closed));
}

bool FStarMedia::LoadVideo(const FString& Path)
{
	if (!Target.IsValid())
	{
		SetError(TEXT("Media is not ready"));
		return false;
	}
	const FString FullPath = FPaths::ConvertRelativePathToFull(Path);
	if (Path.IsEmpty() || !FPaths::FileExists(FullPath))
	{
		SetError(FString::Printf(TEXT("Video not found: %s"), *Path));
		return false;
	}
	TUniquePtr<FStarVideoStream> Stream = MakeUnique<FStarVideoStream>(FullPath);
	if (!Stream->Start())
	{
		SetError(TEXT("The video decoder thread could not start"));
		return false;
	}
	PendingVideo = MoveTemp(Stream);
	LastError.Reset();
	bPlaying = true;
	return true;
}

bool FStarMedia::LoadLogo(const FString& Path)
{
	if (!Target.IsValid())
	{
		SetError(TEXT("Media is not ready"));
		return false;
	}
	UTexture2D* NewLogo = Path.IsEmpty()
		? nullptr
		: StarMediaPrivate::LoadImageTexture(FPaths::ConvertRelativePathToFull(Path), StarMediaPrivate::MaxLogoSize);
	if (!NewLogo)
	{
		SetError(FString::Printf(TEXT("Could not read logo: %s"), *FPaths::GetCleanFilename(Path)));
		return false;
	}
	Logo.Reset(NewLogo);
	LastError.Reset();
	return true;
}

void FStarMedia::ClearLogo()
{
	Logo.Reset();
}

void FStarMedia::SetLogo(FVector2D Center, float Width)
{
	if (Center.ContainsNaN() || !FMath::IsFinite(Width))
	{
		return;
	}
	LogoCenter = FVector2D(FMath::Clamp(Center.X, 0.0, 1.0), FMath::Clamp(Center.Y, 0.0, 1.0));
	LogoWidth = FMath::Clamp(double(Width), 0.02, 1.0);
}

void FStarMedia::TogglePlay()
{
	bPlaying = !bPlaying;
}

void FStarMedia::ResetDemo()
{
	PendingVideo.Reset();
	CurrentVideo.Reset();
	LastError.Reset();
	DemoTime = 0.0;
	bPlaying = true;
}

void FStarMedia::SetError(const FString& Reason)
{
	LastError = Reason;
	NewError = Reason;
}

FString FStarMedia::TakeError()
{
	const FString Reason = NewError;
	NewError.Reset();
	return Reason;
}

FString FStarMedia::Status() const
{
	if (!Target.IsValid())
	{
		return TEXT("Media is not ready");
	}
	FString Source;
	if (CurrentVideo.IsValid())
	{
		Source = CurrentVideo->Name;
	}
	else
	{
		Source = Artwork.IsValid() ? TEXT("Demo artwork") : TEXT("Demo ocean (Pelagic.png could not be loaded)");
	}
	FString Result = Source + (bPlaying ? TEXT(" - playing") : TEXT(" - paused"));
	if (PendingVideo.IsValid())
	{
		Result = FString::Printf(TEXT("Opening %s"), *PendingVideo->Name);
	}
	return LastError.IsEmpty() ? Result : LastError + TEXT(" | ") + Result;
}
