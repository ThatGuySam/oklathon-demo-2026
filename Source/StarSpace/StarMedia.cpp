#include "StarMedia.h"

#include "Async/ParallelFor.h"
#include "CanvasItem.h"
#include "CanvasTypes.h"
#include "Containers/Array.h"
#include "DesktopPlatformModule.h"
#include "Engine/Canvas.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/CriticalSection.h"
#include "HAL/Event.h"
#include "HAL/PlatformProcess.h"
#include "HAL/Runnable.h"
#include "HAL/RunnableThread.h"
#include "IDesktopPlatform.h"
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
#include <cerrno>
#include <string>
#include <vector>

#include <crt_externs.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

namespace StarMediaPrivate
{
	constexpr int32 PictureWidth = 1920;
	constexpr int32 PictureHeight = 1080;
	constexpr int64 FrameBytes = int64(PictureWidth) * PictureHeight * 4;
	constexpr int32 FramesPerStream = 6;
	constexpr int32 MaxArtworkSize = 4096;
	constexpr int32 MaxLogoSize = 1920;

	const TCHAR* const FfmpegPath = TEXT("/opt/homebrew/bin/ffmpeg");
	const TCHAR* const FfprobePath = TEXT("/opt/homebrew/bin/ffprobe");

	bool IsExecutable(const TCHAR* Path)
	{
		return ::access(TCHAR_TO_UTF8(Path), X_OK) == 0;
	}

	/** One child process with piped stdout and stderr. Owned and used by a single thread. */
	class FChildProcess
	{
	public:
		FChildProcess() = default;
		FChildProcess(const FChildProcess&) = delete;
		FChildProcess& operator=(const FChildProcess&) = delete;

		~FChildProcess()
		{
			if (Pid > 0)
			{
				::kill(Pid, SIGKILL);
				int ExitStatus = 0;
				while (::waitpid(Pid, &ExitStatus, 0) < 0 && errno == EINTR)
				{
				}
			}
			CloseDescriptor(OutputRead);
			CloseDescriptor(ErrorRead);
		}

		/** Arguments go straight to the executable, so no shell ever interprets a file name. */
		bool Start(const TCHAR* Executable, const TArray<FString>& Arguments)
		{
			int OutputPipe[2] = {-1, -1};
			int ErrorPipe[2] = {-1, -1};
			if (::pipe(OutputPipe) != 0)
			{
				return false;
			}
			if (::pipe(ErrorPipe) != 0)
			{
				CloseDescriptor(OutputPipe[0]);
				CloseDescriptor(OutputPipe[1]);
				return false;
			}
			for (const int Descriptor : {OutputPipe[0], OutputPipe[1], ErrorPipe[0], ErrorPipe[1]})
			{
				::fcntl(Descriptor, F_SETFD, FD_CLOEXEC);
			}
			::fcntl(OutputPipe[0], F_SETFL, O_NONBLOCK);
			::fcntl(ErrorPipe[0], F_SETFL, O_NONBLOCK);

			posix_spawn_file_actions_t Actions;
			posix_spawn_file_actions_init(&Actions);
			posix_spawn_file_actions_addopen(&Actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0);
			posix_spawn_file_actions_adddup2(&Actions, OutputPipe[1], STDOUT_FILENO);
			posix_spawn_file_actions_adddup2(&Actions, ErrorPipe[1], STDERR_FILENO);

			// The engine ignores SIGPIPE. Restoring the default lets the child die if the game goes away.
			sigset_t DefaultSignals;
			sigemptyset(&DefaultSignals);
			sigaddset(&DefaultSignals, SIGPIPE);
			sigset_t SignalMask;
			sigemptyset(&SignalMask);

			posix_spawnattr_t Attributes;
			posix_spawnattr_init(&Attributes);
			posix_spawnattr_setsigdefault(&Attributes, &DefaultSignals);
			posix_spawnattr_setsigmask(&Attributes, &SignalMask);
			posix_spawnattr_setflags(&Attributes,
				static_cast<short>(POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK));

			const std::string ExecutableUtf8(TCHAR_TO_UTF8(Executable));
			std::vector<std::string> Storage;
			Storage.push_back(ExecutableUtf8);
			for (const FString& Argument : Arguments)
			{
				Storage.emplace_back(TCHAR_TO_UTF8(*Argument));
			}
			std::vector<char*> Argv;
			for (std::string& Argument : Storage)
			{
				Argv.push_back(Argument.data());
			}
			Argv.push_back(nullptr);

			pid_t NewPid = -1;
			const int SpawnResult = ::posix_spawn(
				&NewPid, ExecutableUtf8.c_str(), &Actions, &Attributes, Argv.data(), *_NSGetEnviron());

			posix_spawnattr_destroy(&Attributes);
			posix_spawn_file_actions_destroy(&Actions);
			CloseDescriptor(OutputPipe[1]);
			CloseDescriptor(ErrorPipe[1]);
			OutputRead = OutputPipe[0];
			ErrorRead = ErrorPipe[0];
			if (SpawnResult != 0)
			{
				return false;
			}
			Pid = NewPid;
			return true;
		}

		enum class ERead : uint8
		{
			Data,
			Nothing,
			End
		};

		/** Waits at most 50 ms, so the caller can keep checking its stop flag. */
		ERead Read(uint8* Destination, int64 Capacity, int64& OutBytes)
		{
			OutBytes = 0;
			for (int32 Attempt = 0; Attempt < 2; ++Attempt)
			{
				const ssize_t Count = ::read(OutputRead, Destination, static_cast<size_t>(Capacity));
				if (Count > 0)
				{
					OutBytes = Count;
					return ERead::Data;
				}
				if (Count == 0 || (errno != EAGAIN && errno != EINTR))
				{
					DrainErrors(500);
					return ERead::End;
				}
				if (Attempt == 0)
				{
					pollfd Descriptors[2] = {{OutputRead, POLLIN, 0}, {ErrorRead, POLLIN, 0}};
					::poll(Descriptors, 2, 50);
					DrainErrors(0);
				}
			}
			return ERead::Nothing;
		}

		/** Last non-empty line the child wrote to stderr. */
		FString LastErrorLine() const
		{
			const FString Text(UTF8_TO_TCHAR(ErrorText.c_str()));
			TArray<FString> Lines;
			Text.ParseIntoArrayLines(Lines);
			return Lines.Num() > 0 ? Lines.Last().TrimStartAndEnd().Left(200) : FString();
		}

	private:
		static void CloseDescriptor(int& Descriptor)
		{
			if (Descriptor >= 0)
			{
				::close(Descriptor);
				Descriptor = -1;
			}
		}

		void DrainErrors(int WaitMilliseconds)
		{
			while (ErrorRead >= 0)
			{
				char Buffer[2048];
				const ssize_t Count = ::read(ErrorRead, Buffer, sizeof(Buffer));
				if (Count > 0)
				{
					ErrorText.append(Buffer, static_cast<size_t>(Count));
					if (ErrorText.size() > 8192)
					{
						ErrorText.erase(0, ErrorText.size() - 4096);
					}
					continue;
				}
				if (Count == 0)
				{
					CloseDescriptor(ErrorRead);
					return;
				}
				if (errno == EINTR)
				{
					continue;
				}
				pollfd Descriptor = {ErrorRead, POLLIN, 0};
				if (errno != EAGAIN || WaitMilliseconds <= 0 || ::poll(&Descriptor, 1, WaitMilliseconds) <= 0)
				{
					return;
				}
			}
		}

		pid_t Pid = -1;
		int OutputRead = -1;
		int ErrorRead = -1;
		std::string ErrorText;
	};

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

	struct FStreamRate
	{
		int32 Numerator = 30;
		int32 Denominator = 1;

		double PerSecond() const
		{
			return double(Numerator) / double(Denominator);
		}
	};

	bool ParseRate(const FString& Text, FStreamRate& OutRate)
	{
		FString Top;
		FString Bottom;
		if (!Text.Split(TEXT("/"), &Top, &Bottom))
		{
			return false;
		}
		const FStreamRate Parsed{FCString::Atoi(*Top), FCString::Atoi(*Bottom)};
		if (Parsed.Numerator <= 0 || Parsed.Denominator <= 0)
		{
			return false;
		}
		if (Parsed.PerSecond() > 60.0)
		{
			OutRate = FStreamRate{60, 1};
		}
		else if (Parsed.PerSecond() < 10.0)
		{
			OutRate = FStreamRate{10, 1};
		}
		else
		{
			OutRate = Parsed;
		}
		return true;
	}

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

/** Runs ffmpeg on a worker thread. Only the worker touches the child process. */
class FStarVideoStream final : public FRunnable
{
public:
	explicit FStarVideoStream(const FString& InPath)
		: Name(FPaths::GetCleanFilename(InPath))
		, Input(TEXT("file:") + InPath)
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
	}

	virtual uint32 Run() override
	{
		using namespace StarMediaPrivate;

		FStreamRate Rate;
		if (!Probe(Rate))
		{
			return 0;
		}
		Queue->SetRate(Rate.PerSecond());

		const FString Filter = FString::Printf(
			TEXT("scale=w=%d:h=%d:force_original_aspect_ratio=decrease:flags=bicubic,")
			TEXT("pad=w=%d:h=%d:x=(ow-iw)/2:y=(oh-ih)/2:color=black,setsar=1,fps=%d/%d"),
			PictureWidth, PictureHeight, PictureWidth, PictureHeight, Rate.Numerator, Rate.Denominator);
		const TArray<FString> Arguments = {
			TEXT("-nostdin"), TEXT("-hide_banner"), TEXT("-loglevel"), TEXT("error"),
			TEXT("-protocol_whitelist"), TEXT("file"), TEXT("-stream_loop"), TEXT("-1"),
			TEXT("-i"), Input, TEXT("-map"), TEXT("0:V:0"), TEXT("-an"), TEXT("-sn"), TEXT("-dn"),
			TEXT("-vf"), Filter, TEXT("-pix_fmt"), TEXT("bgra"), TEXT("-f"), TEXT("rawvideo"), TEXT("pipe:1")};

		// ffmpeg loops the input itself. Some containers cannot seek back, so those restart here.
		int64 NextIndex = 0;
		while (!bStopRequested)
		{
			const int64 FirstIndex = NextIndex;
			FChildProcess Child;
			if (!Child.Start(FfmpegPath, Arguments))
			{
				Queue->Fail(TEXT("ffmpeg could not start"));
				return 0;
			}
			DecodeUntilEnd(Child, NextIndex);
			if (!bStopRequested && NextIndex == FirstIndex)
			{
				const FString Reason = Child.LastErrorLine();
				Queue->Fail(Reason.IsEmpty() ? FString(TEXT("no video frames could be decoded")) : Reason);
				return 0;
			}
		}
		return 0;
	}

	const FString Name;
	double PlayTime = 0.0;
	int64 ShownIndex = -1;

private:
	/** Reads the native frame rate. Without ffprobe, playback uses 30 fps. */
	bool Probe(StarMediaPrivate::FStreamRate& OutRate)
	{
		using namespace StarMediaPrivate;

		if (!IsExecutable(FfprobePath))
		{
			return true;
		}
		FChildProcess Child;
		if (!Child.Start(FfprobePath, {
			TEXT("-v"), TEXT("error"), TEXT("-protocol_whitelist"), TEXT("file"),
			TEXT("-select_streams"), TEXT("V:0"), TEXT("-show_entries"), TEXT("stream=avg_frame_rate,r_frame_rate"),
			TEXT("-of"), TEXT("default=noprint_wrappers=1"), Input}))
		{
			return true;
		}

		std::string Output;
		while (!bStopRequested)
		{
			uint8 Buffer[4096];
			int64 Bytes = 0;
			const FChildProcess::ERead Result = Child.Read(Buffer, sizeof(Buffer), Bytes);
			if (Result == FChildProcess::ERead::End)
			{
				break;
			}
			if (Output.size() < 65536)
			{
				Output.append(reinterpret_cast<const char*>(Buffer), static_cast<size_t>(Bytes));
			}
		}
		if (bStopRequested)
		{
			return false;
		}

		TArray<FString> Lines;
		FString(UTF8_TO_TCHAR(Output.c_str())).ParseIntoArrayLines(Lines);
		if (Lines.Num() == 0)
		{
			const FString Reason = Child.LastErrorLine();
			Queue->Fail(Reason.IsEmpty() ? FString(TEXT("the file has no video track")) : Reason);
			return false;
		}
		for (const TCHAR* Key : {TEXT("avg_frame_rate="), TEXT("r_frame_rate=")})
		{
			for (const FString& Line : Lines)
			{
				if (Line.StartsWith(Key) && ParseRate(Line.RightChop(FCString::Strlen(Key)), OutRate))
				{
					return true;
				}
			}
		}
		return true;
	}

	void DecodeUntilEnd(StarMediaPrivate::FChildProcess& Child, int64& NextIndex)
	{
		using namespace StarMediaPrivate;

		while (!bStopRequested)
		{
			const FVideoFramePtr Frame = Queue->TakeFree();
			if (!Frame.IsValid())
			{
				Queue->WaitForFree();
				continue;
			}
			int64 Filled = 0;
			while (Filled < FrameBytes && !bStopRequested)
			{
				int64 Bytes = 0;
				const FChildProcess::ERead Result =
					Child.Read(Frame->Pixels.GetData() + Filled, FrameBytes - Filled, Bytes);
				if (Result == FChildProcess::ERead::End)
				{
					Queue->Recycle(Frame);
					return;
				}
				Filled += Bytes;
			}
			if (Filled < FrameBytes)
			{
				Queue->Recycle(Frame);
				return;
			}
			Frame->Index = NextIndex++;
			Queue->Publish(Frame);
		}
	}

	const FString Input;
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
	// A file dialog blocks the game thread. The cap stops playback from jumping when it closes.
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
			LastError = FString::Printf(TEXT("Could not play %s: %s"), *PendingVideo->Name, *Reason);
			PendingVideo.Reset();
		}
	}
	if (CurrentVideo.IsValid())
	{
		AdvanceVideo(Seconds);
		if (CurrentVideo->Queue->TakeError(Reason))
		{
			LastError = FString::Printf(TEXT("%s stopped: %s"), *CurrentVideo->Name, *Reason);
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

bool FStarMedia::PickFile(const FString& Title, const FString& Filter, FString& OutPath)
{
	IDesktopPlatform* DesktopPlatform = FDesktopPlatformModule::Get();
	if (!DesktopPlatform)
	{
		LastError = TEXT("File dialogs are unavailable");
		return false;
	}
	const void* ParentWindow = FSlateApplication::IsInitialized()
		? FSlateApplication::Get().FindBestParentWindowHandleForDialogs(nullptr)
		: nullptr;
	TArray<FString> Files;
	if (!DesktopPlatform->OpenFileDialog(
			ParentWindow, Title, LastDirectory, FString(), Filter, EFileDialogFlags::None, Files)
		|| Files.Num() == 0)
	{
		return false;
	}
	OutPath = FPaths::ConvertRelativePathToFull(Files[0]);
	LastDirectory = FPaths::GetPath(OutPath);
	return true;
}

void FStarMedia::OpenVideo()
{
	FString Path;
	if (PickFile(TEXT("Choose a video"),
			TEXT("Video files|*.mp4;*.mov;*.m4v;*.mkv;*.webm;*.avi;*.mpg;*.mpeg;*.mts;*.m2ts;*.ts;*.wmv;*.flv;*.ogv;*.mxf;*.gif|")
			TEXT("All files|*.*"),
			Path))
	{
		LoadVideo(Path);
	}
}

void FStarMedia::OpenLogo()
{
	FString Path;
	if (PickFile(TEXT("Choose a logo"), TEXT("PNG or JPEG images|*.png;*.jpg;*.jpeg"), Path))
	{
		LoadLogo(Path);
	}
}

bool FStarMedia::LoadVideo(const FString& Path)
{
	if (!Target.IsValid())
	{
		LastError = TEXT("Media is not ready");
		return false;
	}
	const FString FullPath = FPaths::ConvertRelativePathToFull(Path);
	if (Path.IsEmpty() || !FPaths::FileExists(FullPath))
	{
		LastError = FString::Printf(TEXT("Video not found: %s"), *Path);
		return false;
	}
	if (!StarMediaPrivate::IsExecutable(StarMediaPrivate::FfmpegPath))
	{
		LastError = FString::Printf(TEXT("Video needs ffmpeg at %s"), StarMediaPrivate::FfmpegPath);
		return false;
	}
	TUniquePtr<FStarVideoStream> Stream = MakeUnique<FStarVideoStream>(FullPath);
	if (!Stream->Start())
	{
		LastError = TEXT("The video decoder thread could not start");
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
		LastError = TEXT("Media is not ready");
		return false;
	}
	UTexture2D* NewLogo = Path.IsEmpty()
		? nullptr
		: StarMediaPrivate::LoadImageTexture(FPaths::ConvertRelativePathToFull(Path), StarMediaPrivate::MaxLogoSize);
	if (!NewLogo)
	{
		LastError = FString::Printf(TEXT("Could not read logo: %s"), *FPaths::GetCleanFilename(Path));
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
