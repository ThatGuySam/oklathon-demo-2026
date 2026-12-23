#include "StarCamera.h"

#include "StarCalibration.h"
#include "StarCameraSource.h"

#include "CanvasItem.h"
#include "Engine/Canvas.h"
#include "Engine/Texture2D.h"
#include "HAL/PlatformTime.h"
#include "RHI.h"
#include "UObject/StrongObjectPtr.h"

#include <chrono>
#include <string>

namespace StarCameraConfig
{
	constexpr double StartTimeoutSeconds = PLATFORM_APPLE ? 8.0 : 12.0; // FFmpeg lists cameras and tries two modes
	constexpr double FrameStallSeconds = 3.0;
	constexpr double SettleSeconds = 0.6;
	constexpr int32 FramesPerStep = 6;
	constexpr double StepTimeoutSeconds = 6.0;
	constexpr double TotalTimeoutSeconds = 30.0;
	constexpr int32 FiducialCount = 4;
	// Fiducial half-size as a fraction of the shorter output dimension.
	constexpr double FiducialHalfSize = 0.04;
	const StarCalibration::Vec2 ProjectorFiducials[FiducialCount] = {{0.2, 0.2}, {0.8, 0.2}, {0.8, 0.8}, {0.2, 0.8}};
}

namespace
{
	using ECameraState = StarCameraSource::State;

	FString ToFString(const std::string& Value)
	{
		return FString(UTF8_TO_TCHAR(Value.c_str()));
	}
}

struct FStarCameraImpl
{
	TUniquePtr<StarCameraSource> Source = MakeUnique<StarCameraSource>();
	ECameraState State = ECameraState::Off;
	FString Message; // set only in the Failed state
	double StartTime = 0.0;
	StarCameraDevice Selected; // kept while the camera is off
	bool bNextWanted = false; // N was pressed with the camera off, and only Open can tell which one is next

	TStrongObjectPtr<UTexture2D> Texture;
	StarCameraFrame Frame;
	bool bHasFrame = false; // from the camera that is on now
	double LastFrameTime = 0.0;

	bool bCalibrating = false;
	int32 CalStep = 0; // 0 = black baseline, 1..4 = fiducial index + 1.
	double CalStartTime = 0.0;
	double StepShownTime = -1.0;
	double StepStartTime = 0.0;
	int32 StepFrames = 0;
	int32 LumaWidth = 0;
	int32 LumaHeight = 0;
	TArray<float> Accum;
	TArray<float> Baseline;
	StarCalibration::Vec2 CameraFiducials[StarCameraConfig::FiducialCount];
	StarCalibration::Vec2 CameraTarget[4];
	bool bHasResult = false;
	TArray<FVector2D> Result;
	FString CalMessage;

	bool Enabled() const
	{
		return State == ECameraState::AwaitingPermission || State == ECameraState::Starting || State == ECameraState::Running;
	}

	void Open(bool bNext)
	{
		Source->Open(Selected.Id, bNext || bNextWanted);
		bNextWanted = false;
		// There is no other camera, so this one goes on. FFmpeg starts it again instead, and Device() is empty at first.
		if (Enabled() && Source->Poll() == State && !Selected.Id.empty() && Source->Device().Id == Selected.Id)
		{
			return;
		}
		Forget();
		State = ECameraState::Starting; // Tick looks up the real state
		StartTime = FPlatformTime::Seconds();
	}

	void Close()
	{
		Source->Close();
		Forget();
		State = ECameraState::Off;
	}

	/** Drops what belongs to the camera that was on. */
	void Forget()
	{
		if (bCalibrating)
		{
			FailCalibration(TEXT("camera stopped"));
		}
		Frame = StarCameraFrame();
		bHasFrame = false;
		Message.Reset();
	}

	void SetError(const FString& InMessage)
	{
		Close();
		State = ECameraState::Failed;
		Message = InMessage;
	}

	FString FailureText() const
	{
		const FString Reason = ToFString(Source->Error());
#if PLATFORM_APPLE
		return Reason; // a whole sentence, because only that code knows about permission
#else
		const StarCameraDevice Device = Source->Device();
		if (Device.Id.empty())
		{
			return Reason; // no camera was found, or FFmpeg does not work
		}
		// Windows reports a blocked camera and a busy one in the same way.
		return FString::Printf(TEXT("Camera '%s' does not work: %s%s"), *ToFString(Device.Name), *Reason,
			PLATFORM_WINDOWS ? TEXT(". Close other camera apps, and check Settings > Privacy & security > Camera") : TEXT(""));
#endif
	}

	bool PullFrame()
	{
		if (!Source->TakeFrame(Frame) || Frame.Width <= 0 || Frame.Height <= 0)
		{
			return false;
		}
		// A picture can wait here while the game stalls. Calibration must not take it for a new one.
		LastFrameTime = FPlatformTime::Seconds() - std::chrono::duration<double>(std::chrono::steady_clock::now() - Frame.Arrived).count();
		return Frame.Pixels.size() == static_cast<size_t>(Frame.Width) * static_cast<size_t>(Frame.Height) * 4;
	}

	void UploadPreview()
	{
		if (!Texture.IsValid() || Texture->GetSizeX() != Frame.Width || Texture->GetSizeY() != Frame.Height)
		{
			UTexture2D* Created = UTexture2D::CreateTransient(Frame.Width, Frame.Height, PF_B8G8R8A8);
			if (!Created)
			{
				return;
			}
			Created->SRGB = true;
			Created->UpdateResource();
			Texture.Reset(Created);
		}
		if (!Texture->GetResource())
		{
			return;
		}
		const int32 Bytes = static_cast<int32>(Frame.Pixels.size());
		uint8* Upload = static_cast<uint8*>(FMemory::Malloc(Bytes));
		FMemory::Memcpy(Upload, Frame.Pixels.data(), Bytes);
		FUpdateTextureRegion2D* Region = new FUpdateTextureRegion2D(0, 0, 0, 0, Frame.Width, Frame.Height);
		Texture->UpdateTextureRegions(0, 1, Region, static_cast<uint32>(Frame.Width * 4), 4, Upload,
			[](uint8* SrcData, const FUpdateTextureRegion2D* Regions)
			{
				FMemory::Free(SrcData);
				delete Regions;
			});
	}

	void BeginStep(int32 Step)
	{
		CalStep = Step;
		StepShownTime = -1.0;
		StepStartTime = FPlatformTime::Seconds();
		StepFrames = 0;
		// SetNumZeroed would zero only newly added elements and keep the previous step's average.
		Accum.Init(0.0f, LumaWidth * LumaHeight);
	}

	void FailCalibration(const FString& Reason)
	{
		bCalibrating = false;
		bHasResult = false;
		Accum.Empty();
		Baseline.Empty();
		CalMessage = FString::Printf(TEXT("Calibration failed: %s"), *Reason);
	}

	void AccumulateLuma()
	{
		const uint8* Pixels = Frame.Pixels.data();
		float* Destination = Accum.GetData();
		for (int32 Y = 0; Y < LumaHeight; ++Y)
		{
			const uint8* Row0 = Pixels + static_cast<SIZE_T>(Y * 2) * Frame.Width * 4;
			const uint8* Row1 = Row0 + static_cast<SIZE_T>(Frame.Width) * 4;
			for (int32 X = 0; X < LumaWidth; ++X)
			{
				const uint8* P[4] = {Row0 + X * 8, Row0 + X * 8 + 4, Row1 + X * 8, Row1 + X * 8 + 4};
				float Sum = 0.0f;
				for (const uint8* Pixel : P)
				{
					Sum += 0.114f * Pixel[0] + 0.587f * Pixel[1] + 0.299f * Pixel[2];
				}
				Destination[Y * LumaWidth + X] += Sum * 0.25f;
			}
		}
	}

	void FeedCalibration()
	{
		if (StepShownTime < 0.0 || LastFrameTime < StepShownTime + StarCameraConfig::SettleSeconds)
		{
			return;
		}
		if (Frame.Width / 2 != LumaWidth || Frame.Height / 2 != LumaHeight)
		{
			FailCalibration(TEXT("camera resolution changed"));
			return;
		}
		AccumulateLuma();
		if (++StepFrames < StarCameraConfig::FramesPerStep)
		{
			return;
		}

		const float Scale = 1.0f / static_cast<float>(StepFrames);
		for (float& Value : Accum)
		{
			Value *= Scale;
		}

		if (CalStep == 0)
		{
			Baseline = Accum;
		}
		else
		{
			const StarCalibration::BlobResult Blob = StarCalibration::DetectBlob(Baseline.GetData(), Accum.GetData(), LumaWidth, LumaHeight);
			if (!Blob.Ok)
			{
				FailCalibration(FString::Printf(TEXT("marker %d: %s"), CalStep, UTF8_TO_TCHAR(Blob.Reason.c_str())));
				return;
			}
			CameraFiducials[CalStep - 1] = Blob.Center;
		}

		if (CalStep < StarCameraConfig::FiducialCount)
		{
			BeginStep(CalStep + 1);
			return;
		}

		StarCalibration::Vec2 Corners[4];
		std::string Reason;
		if (!StarCalibration::SolveProjectorCorners(StarCameraConfig::ProjectorFiducials, CameraFiducials, CameraTarget, Corners, Reason))
		{
			FailCalibration(UTF8_TO_TCHAR(Reason.c_str()));
			return;
		}
		Result.Reset();
		for (const StarCalibration::Vec2& Corner : Corners)
		{
			Result.Add(FVector2D(Corner.X, Corner.Y));
		}
		bHasResult = true;
		bCalibrating = false;
		Accum.Empty();
		Baseline.Empty();
		CalMessage = TEXT("Calibration succeeded");
	}

	void Tick()
	{
		const double Now = FPlatformTime::Seconds();
		if (Enabled())
		{
			const ECameraState Previous = State;
			State = Source->Poll();
			if (const StarCameraDevice Device = Source->Device(); !Device.Id.empty())
			{
				Selected = Device;
			}
			if (State == ECameraState::AwaitingPermission || (State == ECameraState::Starting && Previous != State))
			{
				StartTime = Now; // the time a person takes to answer does not count
			}
			if (State == ECameraState::Running && Previous != State)
			{
				LastFrameTime = Now;
			}

			if (State == ECameraState::Failed)
			{
				SetError(FailureText());
			}
			else if (State == ECameraState::Starting && Now - StartTime > StarCameraConfig::StartTimeoutSeconds)
			{
				const FString Name = ToFString(Source->Device().Name);
				SetError(Name.IsEmpty() ? FString(TEXT("The camera did not start")) : FString::Printf(TEXT("Camera '%s' did not start"), *Name));
			}
			else if (State == ECameraState::Running && PullFrame())
			{
				bHasFrame = true;
				UploadPreview();
				if (bCalibrating)
				{
					FeedCalibration();
				}
			}
		}

		if (bCalibrating)
		{
			if (State != ECameraState::Running)
			{
				FailCalibration(TEXT("camera not running"));
			}
			else if (Now - CalStartTime > StarCameraConfig::TotalTimeoutSeconds)
			{
				FailCalibration(TEXT("timed out"));
			}
			else if (Now - StepStartTime > StarCameraConfig::StepTimeoutSeconds)
			{
				FailCalibration(TEXT("timed out waiting for camera frames"));
			}
		}
	}

	FString CalibrationStatus() const
	{
		if (CalStep == 0)
		{
			return TEXT("Calibrating: black baseline");
		}
		return FString::Printf(TEXT("Calibrating: marker %d of %d"), CalStep, StarCameraConfig::FiducialCount);
	}
};

FStarCamera::FStarCamera()
	: Impl(MakeUnique<FStarCameraImpl>())
{
}

FStarCamera::~FStarCamera()
{
	Shutdown();
}

void FStarCamera::NextDevice()
{
	if (Impl->Enabled())
	{
		Impl->Open(true);
		return;
	}
	// Only Toggle may ask for permission, so this opens nothing.
	Impl->Close();
	Impl->bNextWanted = !StarCameraSource::Next(Impl->Selected);
	if (!Impl->bNextWanted && Impl->Selected.Id.empty())
	{
		Impl->SetError(TEXT("No camera found"));
	}
}

void FStarCamera::Toggle()
{
	if (Impl->Enabled())
	{
		Impl->Close();
	}
	else
	{
		Impl->Open(false);
	}
}

void FStarCamera::Tick()
{
	Impl->Tick();
}

UTexture2D* FStarCamera::Preview() const
{
	// Without a frame from this camera the texture may still show the previous one.
	return Impl->State == ECameraState::Running && Impl->bHasFrame && Impl->Texture.IsValid() ? Impl->Texture.Get() : nullptr;
}

FString FStarCamera::Status() const
{
	const FString Name = ToFString(Impl->Selected.Name);
	FString Text;
	switch (Impl->State)
	{
	case ECameraState::Off:
		Text = FString::Printf(TEXT("Camera off (%s)"),
			Impl->bNextWanted ? TEXT("next camera") : Name.IsEmpty() ? TEXT("no camera selected") : *Name);
		break;
	case ECameraState::AwaitingPermission:
		Text = TEXT("Waiting for camera permission");
		break;
	case ECameraState::Starting:
	{
		// Unknown until the source has looked for cameras.
		const std::string Starting = Impl->Source->Device().Name;
		Text = FString::Printf(TEXT("Starting %s"), Starting.empty() ? TEXT("camera") : *ToFString(Starting));
		break;
	}
	case ECameraState::Running:
		if (!Impl->bHasFrame || FPlatformTime::Seconds() - Impl->LastFrameTime > StarCameraConfig::FrameStallSeconds)
		{
			Text = FString::Printf(TEXT("%s: waiting for frames"), *Name);
		}
		else
		{
			Text = FString::Printf(TEXT("%s %dx%d"), *Name, Impl->Frame.Width, Impl->Frame.Height);
		}
		break;
	case ECameraState::Failed:
	default:
		Text = Impl->Message;
		break;
	}
	if (Impl->bCalibrating)
	{
		Text += TEXT(" | ") + Impl->CalibrationStatus();
	}
	else if (!Impl->CalMessage.IsEmpty())
	{
		Text += TEXT(" | ") + Impl->CalMessage;
	}
	return Text;
}

bool FStarCamera::Active() const
{
	return Impl->Enabled();
}

void FStarCamera::Calibrate(const TArray<FVector2D>& CameraTarget)
{
	FStarCameraImpl& State = *Impl;
	State.bHasResult = false;
	if (State.State != ECameraState::Running || !State.bHasFrame || State.Frame.Width < 16 || State.Frame.Height < 16)
	{
		State.FailCalibration(TEXT("camera is not running"));
		return;
	}
	if (CameraTarget.Num() != 4)
	{
		State.FailCalibration(TEXT("need exactly four target corners"));
		return;
	}
	for (int32 Index = 0; Index < 4; ++Index)
	{
		const FVector2D& Corner = CameraTarget[Index];
		if (!FMath::IsFinite(Corner.X) || !FMath::IsFinite(Corner.Y) || Corner.X < 0.0 || Corner.X > 1.0 || Corner.Y < 0.0 || Corner.Y > 1.0)
		{
			State.FailCalibration(TEXT("target corners must lie inside the camera preview"));
			return;
		}
		State.CameraTarget[Index] = {Corner.X, Corner.Y};
	}
	if (!StarCalibration::IsConvex(State.CameraTarget) || StarCalibration::SignedArea(State.CameraTarget) <= 0.0)
	{
		State.FailCalibration(TEXT("mark corners clockwise from top-left as a convex shape"));
		return;
	}

	State.LumaWidth = State.Frame.Width / 2;
	State.LumaHeight = State.Frame.Height / 2;
	State.Baseline.Empty();
	State.bCalibrating = true;
	State.CalStartTime = FPlatformTime::Seconds();
	State.CalMessage.Reset();
	State.BeginStep(0);
}

void FStarCamera::DrawPattern(UCanvas* Canvas)
{
	if (!Canvas || !Impl->bCalibrating)
	{
		return;
	}
	const double Width = Canvas->ClipX;
	const double Height = Canvas->ClipY;
	FCanvasTileItem Background(FVector2D(0.0, 0.0), FVector2D(Width, Height), FLinearColor::Black);
	Background.BlendMode = SE_BLEND_Opaque;
	Canvas->DrawItem(Background);

	if (Impl->CalStep >= 1 && Impl->CalStep <= StarCameraConfig::FiducialCount)
	{
		const StarCalibration::Vec2& Center = StarCameraConfig::ProjectorFiducials[Impl->CalStep - 1];
		const double Half = StarCameraConfig::FiducialHalfSize * FMath::Min(Width, Height);
		FCanvasTileItem Marker(FVector2D(Center.X * Width - Half, Center.Y * Height - Half), FVector2D(Half * 2.0, Half * 2.0), FLinearColor::White);
		Marker.BlendMode = SE_BLEND_Opaque;
		Canvas->DrawItem(Marker);
	}
	if (Impl->StepShownTime < 0.0)
	{
		Impl->StepShownTime = FPlatformTime::Seconds();
	}
}

bool FStarCamera::Calibrating() const
{
	return Impl->bCalibrating;
}

bool FStarCamera::TakeResult(TArray<FVector2D>& OutProjectorCorners)
{
	if (!Impl->bHasResult)
	{
		return false;
	}
	OutProjectorCorners = Impl->Result;
	Impl->bHasResult = false;
	return true;
}

void FStarCamera::Cancel()
{
	if (Impl->bCalibrating)
	{
		Impl->FailCalibration(TEXT("cancelled"));
	}
}

void FStarCamera::Shutdown()
{
	if (!Impl)
	{
		return;
	}
	Impl->bCalibrating = false;
	Impl->Close();
	Impl->Source = MakeUnique<StarCameraSource>(); // waits until the old one has released the camera
	Impl->Texture.Reset();
}
