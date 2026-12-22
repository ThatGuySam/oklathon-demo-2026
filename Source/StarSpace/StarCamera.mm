#include "StarCamera.h"

#include "StarCalibration.h"

#include "CanvasItem.h"
#include "Engine/Canvas.h"
#include "Engine/Texture2D.h"
#include "HAL/CriticalSection.h"
#include "HAL/PlatformTime.h"
#include "Misc/ScopeLock.h"
#include "RHI.h"
#include "Templates/SharedPointer.h"
#include "UObject/StrongObjectPtr.h"

#include <atomic>
#include <string>

#include <dlfcn.h>
#include <libproc.h>
#include <unistd.h>

// Must come first: it keeps CarbonCore's FVector from colliding with Unreal's.
#include "Mac/MacSystemIncludes.h"

#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>

#if __has_feature(objc_arc)
#define STAR_OBJC_RETAIN(Object) (Object)
#define STAR_OBJC_RELEASE(Object) do { Object = nil; } while (0)
#define STAR_DISPATCH_RELEASE(Queue) do { Queue = nullptr; } while (0)
#else
#define STAR_OBJC_RETAIN(Object) [(Object) retain]
#define STAR_OBJC_RELEASE(Object) do { [Object release]; Object = nil; } while (0)
#define STAR_DISPATCH_RELEASE(Queue) do { if (Queue) { dispatch_release(Queue); } Queue = nullptr; } while (0)
#endif

namespace StarCameraConfig
{
	constexpr double StartTimeoutSeconds = 8.0;
	constexpr double FrameStallSeconds = 3.0;
	constexpr double ShutdownWaitSeconds = 3.0;
	constexpr double SettleSeconds = 0.6;
	constexpr int32 FramesPerStep = 6;
	constexpr double StepTimeoutSeconds = 6.0;
	constexpr double TotalTimeoutSeconds = 30.0;
	constexpr int32 FiducialCount = 4;
	// Fiducial half-size as a fraction of the shorter output dimension.
	constexpr double FiducialHalfSize = 0.04;
	const StarCalibration::Vec2 ProjectorFiducials[FiducialCount] = {{0.2, 0.2}, {0.8, 0.2}, {0.8, 0.8}, {0.2, 0.8}};
}

// State shared with AVFoundation callback threads. A fresh instance is made for every session
// so late callbacks from a torn-down session cannot touch a newer one.
struct FStarCameraShared
{
	FCriticalSection Lock;
	TArray<uint8> Pixels;
	int32 Width = 0;
	int32 Height = 0;
	uint64 FrameId = 0;
	double FrameTime = 0.0;

	std::atomic<int32> Permission{-1};
	std::atomic<bool> Running{false};
	std::atomic<bool> StartFailed{false};
	std::atomic<bool> Stopped{false};
	std::atomic<bool> Cancelled{false};
};

using FStarCameraSharedPtr = TSharedPtr<FStarCameraShared, ESPMode::ThreadSafe>;

@interface StarSpaceCameraDelegate : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate>
{
@public
	FStarCameraSharedPtr Shared;
}
- (void)sessionStopped:(NSNotification*)Notification;
@end

@implementation StarSpaceCameraDelegate

- (void)captureOutput:(AVCaptureOutput*)CaptureOutput didOutputSampleBuffer:(CMSampleBufferRef)SampleBuffer fromConnection:(AVCaptureConnection*)Connection
{
	FStarCameraSharedPtr Local = Shared;
	if (!Local.IsValid())
	{
		return;
	}
	CVImageBufferRef Image = CMSampleBufferGetImageBuffer(SampleBuffer);
	if (!Image || CVPixelBufferGetPixelFormatType(Image) != kCVPixelFormatType_32BGRA)
	{
		return;
	}
	if (CVPixelBufferLockBaseAddress(Image, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess)
	{
		return;
	}
	const uint8* Base = static_cast<const uint8*>(CVPixelBufferGetBaseAddress(Image));
	const size_t FrameWidth = CVPixelBufferGetWidth(Image);
	const size_t FrameHeight = CVPixelBufferGetHeight(Image);
	const size_t Stride = CVPixelBufferGetBytesPerRow(Image);
	if (Base && FrameWidth > 0 && FrameHeight > 0 && FrameWidth <= 8192 && FrameHeight <= 8192 && Stride >= FrameWidth * 4)
	{
		const size_t RowBytes = FrameWidth * 4;
		const double Now = FPlatformTime::Seconds();
		FScopeLock ScopeLock(&Local->Lock);
		Local->Pixels.SetNumUninitialized(static_cast<int32>(RowBytes * FrameHeight));
		uint8* Destination = Local->Pixels.GetData();
		for (size_t Row = 0; Row < FrameHeight; ++Row)
		{
			FMemory::Memcpy(Destination + Row * RowBytes, Base + Row * Stride, RowBytes);
		}
		Local->Width = static_cast<int32>(FrameWidth);
		Local->Height = static_cast<int32>(FrameHeight);
		Local->FrameTime = Now;
		++Local->FrameId;
	}
	CVPixelBufferUnlockBaseAddress(Image, kCVPixelBufferLock_ReadOnly);
}

- (void)sessionStopped:(NSNotification*)Notification
{
	FStarCameraSharedPtr Local = Shared;
	if (Local.IsValid())
	{
		Local->Stopped = true;
	}
}

@end

namespace
{
	FString ToFString(NSString* Value)
	{
		return Value ? FString(UTF8_TO_TCHAR([Value UTF8String])) : FString();
	}

	NSString* ToNSString(const FString& Value)
	{
		return [NSString stringWithUTF8String:TCHAR_TO_UTF8(*Value)];
	}

	bool IsNonEmptyCFString(CFTypeRef Value)
	{
		return Value && CFGetTypeID(Value) == CFStringGetTypeID() && CFStringGetLength(static_cast<CFStringRef>(Value)) > 0;
	}

	// macOS kills a process that requests the camera when the process it holds responsible has no
	// usage description. That is this app when opened from Finder or `open`, but the launching
	// terminal or tool when the binary is executed directly. OutLauncher is set only in that case.
	bool DeclaresCameraUsage(FString& OutLauncher)
	{
		using FResponsiblePidFunction = pid_t (*)(pid_t);
		const CFStringRef UsageKey = CFSTR("NSCameraUsageDescription");

		// Not in the public SDK, so it is looked up at run time and is optional.
		const FResponsiblePidFunction ResponsiblePid = reinterpret_cast<FResponsiblePidFunction>(dlsym(RTLD_DEFAULT, "responsibility_get_pid_responsible_for_pid"));
		const pid_t SelfPid = getpid();
		const pid_t HostPid = ResponsiblePid ? ResponsiblePid(SelfPid) : SelfPid;
		if (HostPid <= 0 || HostPid == SelfPid)
		{
			CFBundleRef MainBundle = CFBundleGetMainBundle();
			return MainBundle && IsNonEmptyCFString(CFBundleGetValueForInfoDictionaryKey(MainBundle, UsageKey));
		}

		OutLauncher = TEXT("another process");
		char HostPath[PROC_PIDPATHINFO_MAXSIZE] = {};
		if (proc_pidpath(HostPid, HostPath, sizeof(HostPath)) <= 0)
		{
			return false;
		}
		NSString* Executable = [NSString stringWithUTF8String:HostPath];
		if (!Executable)
		{
			return false;
		}
		NSString* BundlePath = Executable;
		for (NSString* Parent = Executable; Parent.length > 1; Parent = Parent.stringByDeletingLastPathComponent)
		{
			if ([Parent.pathExtension isEqualToString:@"app"])
			{
				BundlePath = Parent;
				break;
			}
		}
		OutLauncher = ToFString(BundlePath.lastPathComponent);

		// Accepts a bundle directory or a bare executable with an embedded Info.plist.
		CFDictionaryRef Info = CFBundleCopyInfoDictionaryForURL((__bridge CFURLRef)[NSURL fileURLWithPath:BundlePath]);
		if (!Info)
		{
			return false;
		}
		const bool bDeclared = IsNonEmptyCFString(CFDictionaryGetValue(Info, UsageKey));
		CFRelease(Info);
		return bDeclared;
	}

	enum class ECameraState : uint8
	{
		Off,
		Requesting,
		Starting,
		Running,
		Error
	};
}

struct FStarCameraImpl
{
	ECameraState State = ECameraState::Off;
	FString Message;
	double StartTime = 0.0;

	TArray<FString> DeviceIds;
	TArray<FString> DeviceNames;
	FString SelectedId;
	FString SelectedName;

	FStarCameraSharedPtr Shared;
	AVCaptureSession* Session = nil;
	AVCaptureDeviceInput* Input = nil;
	AVCaptureVideoDataOutput* Output = nil;
	AVCaptureDevice* Device = nil;
	StarSpaceCameraDelegate* Delegate = nil;
	// Shared by successive sessions so a new one starts only after the previous one has stopped.
	dispatch_queue_t SessionQueue = nullptr;
	dispatch_queue_t VideoQueue = nullptr;

	TStrongObjectPtr<UTexture2D> Texture;
	TArray<uint8> Frame;
	int32 FrameWidth = 0;
	int32 FrameHeight = 0;
	uint64 LastFrameId = 0;
	double LastFrameTime = 0.0;
	double LastFrameSeenAt = 0.0;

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

	void RefreshDevices()
	{
		DeviceIds.Reset();
		DeviceNames.Reset();
		@autoreleasepool
		{
			NSMutableArray<AVCaptureDeviceType>* Types = [NSMutableArray arrayWithObject:AVCaptureDeviceTypeBuiltInWideAngleCamera];
			if (@available(macOS 14.0, *))
			{
				[Types addObject:AVCaptureDeviceTypeExternal];
				[Types addObject:AVCaptureDeviceTypeContinuityCamera];
			}
			else
			{
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
				[Types addObject:AVCaptureDeviceTypeExternalUnknown];
#pragma clang diagnostic pop
			}
			AVCaptureDeviceDiscoverySession* Discovery = [AVCaptureDeviceDiscoverySession discoverySessionWithDeviceTypes:Types mediaType:AVMediaTypeVideo position:AVCaptureDevicePositionUnspecified];
			for (AVCaptureDevice* Candidate in Discovery.devices)
			{
				if (Candidate.uniqueID && !DeviceIds.Contains(ToFString(Candidate.uniqueID)))
				{
					DeviceIds.Add(ToFString(Candidate.uniqueID));
					DeviceNames.Add(ToFString(Candidate.localizedName));
				}
			}
		}
		if (!DeviceIds.Contains(SelectedId))
		{
			SelectedId = DeviceIds.Num() > 0 ? DeviceIds[0] : FString();
			SelectedName = DeviceNames.Num() > 0 ? DeviceNames[0] : FString();
		}
	}

	bool Enabled() const
	{
		return State == ECameraState::Requesting || State == ECameraState::Starting || State == ECameraState::Running;
	}

	void SetError(const FString& InMessage)
	{
		Teardown();
		State = ECameraState::Error;
		Message = InMessage;
	}

	void Enable()
	{
		@autoreleasepool
		{
			FString Launcher;
			if (!DeclaresCameraUsage(Launcher))
			{
				State = ECameraState::Error;
				Message = Launcher.IsEmpty()
					? FString(TEXT("Camera unavailable: this app's Info.plist has no NSCameraUsageDescription"))
					: FString::Printf(TEXT("Camera unavailable: launched by '%s', which has no NSCameraUsageDescription. Launch from Finder or with 'open'"), *Launcher);
				return;
			}
			Shared = MakeShared<FStarCameraShared, ESPMode::ThreadSafe>();
			switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo])
			{
			case AVAuthorizationStatusAuthorized:
				StartSession();
				break;
			case AVAuthorizationStatusNotDetermined:
			{
				State = ECameraState::Requesting;
				Message.Reset();
				FStarCameraSharedPtr Pending = Shared;
				[AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL bGranted) {
					Pending->Permission = bGranted ? 1 : 0;
				}];
				break;
			}
			case AVAuthorizationStatusDenied:
				SetError(TEXT("Camera access denied. Allow this app under System Settings > Privacy & Security > Camera, then toggle again"));
				break;
			case AVAuthorizationStatusRestricted:
			default:
				SetError(TEXT("Camera access is restricted on this Mac"));
				break;
			}
		}
	}

	void StartSession()
	{
		RefreshDevices();
		if (SelectedId.IsEmpty())
		{
			SetError(TEXT("No camera found"));
			return;
		}
		@autoreleasepool
		{
			AVCaptureDevice* Selected = [AVCaptureDevice deviceWithUniqueID:ToNSString(SelectedId)];
			if (!Selected)
			{
				SetError(FString::Printf(TEXT("Camera '%s' is no longer available"), *SelectedName));
				return;
			}

			if (!SessionQueue)
			{
				SessionQueue = dispatch_queue_create("com.starspace.camera.session", DISPATCH_QUEUE_SERIAL);
			}

			NSError* InputError = nil;
			Input = [[AVCaptureDeviceInput alloc] initWithDevice:Selected error:&InputError];
			if (!Input)
			{
				SetError(FString::Printf(TEXT("Cannot open '%s': %s"), *SelectedName, *ToFString(InputError.localizedDescription)));
				return;
			}

			Session = [[AVCaptureSession alloc] init];
			[Session beginConfiguration];
			if (![Session canAddInput:Input])
			{
				[Session commitConfiguration];
				SetError(FString::Printf(TEXT("Camera '%s' is busy or unsupported"), *SelectedName));
				return;
			}
			[Session addInput:Input];
			// Chosen after adding the input: a preset the device lacks would make canAddInput fail.
			if ([Session canSetSessionPreset:AVCaptureSessionPreset1280x720])
			{
				Session.sessionPreset = AVCaptureSessionPreset1280x720;
			}
			else if ([Session canSetSessionPreset:AVCaptureSessionPreset640x480])
			{
				Session.sessionPreset = AVCaptureSessionPreset640x480;
			}

			Output = [[AVCaptureVideoDataOutput alloc] init];
			Output.videoSettings = @{(id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA)};
			Output.alwaysDiscardsLateVideoFrames = YES;
			Delegate = [[StarSpaceCameraDelegate alloc] init];
			Delegate->Shared = Shared;
			VideoQueue = dispatch_queue_create("com.starspace.camera.video", DISPATCH_QUEUE_SERIAL);
			[Output setSampleBufferDelegate:Delegate queue:VideoQueue];
			if (![Session canAddOutput:Output])
			{
				[Session commitConfiguration];
				SetError(TEXT("Camera output unsupported"));
				return;
			}
			[Session addOutput:Output];
			[Session commitConfiguration];

			Device = STAR_OBJC_RETAIN(Selected);
			NSNotificationCenter* Center = [NSNotificationCenter defaultCenter];
			[Center addObserver:Delegate selector:@selector(sessionStopped:) name:AVCaptureSessionRuntimeErrorNotification object:Session];
			[Center addObserver:Delegate selector:@selector(sessionStopped:) name:AVCaptureSessionDidStopRunningNotification object:Session];
			[Center addObserver:Delegate selector:@selector(sessionStopped:) name:AVCaptureDeviceWasDisconnectedNotification object:Device];

			AVCaptureSession* StartingSession = Session;
			FStarCameraSharedPtr StartingShared = Shared;
			dispatch_async(SessionQueue, ^{
				if (StartingShared->Cancelled)
				{
					return;
				}
				[StartingSession startRunning];
				if (StartingSession.isRunning)
				{
					StartingShared->Running = true;
				}
				else
				{
					StartingShared->StartFailed = true;
				}
			});
		}
		State = ECameraState::Starting;
		StartTime = FPlatformTime::Seconds();
		LastFrameSeenAt = StartTime;
		Message.Reset();
	}

	// Never blocks: startRunning and stopRunning can take seconds, or hang with a faulty device.
	void Teardown()
	{
		if (bCalibrating)
		{
			FailCalibration(TEXT("camera stopped"));
		}
		if (Shared.IsValid())
		{
			Shared->Cancelled = true;
		}
		@autoreleasepool
		{
			if (Delegate)
			{
				[[NSNotificationCenter defaultCenter] removeObserver:Delegate];
			}
			if (Session && SessionQueue)
			{
				// The block captures locals only, never this. It retains them until it has run,
				// with or without ARC, so the references held here can be dropped immediately.
				AVCaptureSession* OldSession = Session;
				AVCaptureDeviceInput* OldInput = Input;
				AVCaptureVideoDataOutput* OldOutput = Output;
				StarSpaceCameraDelegate* OldDelegate = Delegate;
				dispatch_queue_t OldVideoQueue = VideoQueue;
				dispatch_async(SessionQueue, ^{
					[OldOutput setSampleBufferDelegate:nil queue:nullptr];
					if (OldSession.isRunning)
					{
						[OldSession stopRunning];
					}
					if (OldVideoQueue)
					{
						// The output does not retain its delegate, so drain in-flight callbacks
						// while this block still keeps the delegate alive.
						dispatch_sync(OldVideoQueue, ^{
							(void)OldDelegate;
						});
					}
					if (OldOutput && [OldSession.outputs containsObject:OldOutput])
					{
						[OldSession removeOutput:OldOutput];
					}
					if (OldInput && [OldSession.inputs containsObject:OldInput])
					{
						[OldSession removeInput:OldInput];
					}
				});
			}
			STAR_OBJC_RELEASE(Output);
			STAR_OBJC_RELEASE(Input);
			STAR_OBJC_RELEASE(Session);
			STAR_OBJC_RELEASE(Device);
			STAR_OBJC_RELEASE(Delegate);
			STAR_DISPATCH_RELEASE(VideoQueue);
		}
		Shared.Reset();
		Frame.Reset();
		FrameWidth = 0;
		FrameHeight = 0;
		LastFrameId = 0;
		State = ECameraState::Off;
	}

	// Gives queued teardown a bounded time to finish, so a hung device cannot block exit.
	void ReleaseSessionQueue()
	{
		if (!SessionQueue)
		{
			return;
		}
		dispatch_semaphore_t Drained = dispatch_semaphore_create(0);
		dispatch_async(SessionQueue, ^{
			dispatch_semaphore_signal(Drained);
		});
		dispatch_semaphore_wait(Drained, dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(StarCameraConfig::ShutdownWaitSeconds * NSEC_PER_SEC)));
		STAR_DISPATCH_RELEASE(Drained);
		STAR_DISPATCH_RELEASE(SessionQueue);
	}

	bool PullFrame()
	{
		if (!Shared.IsValid())
		{
			return false;
		}
		FScopeLock ScopeLock(&Shared->Lock);
		if (Shared->FrameId == LastFrameId || Shared->Pixels.Num() == 0)
		{
			return false;
		}
		Swap(Frame, Shared->Pixels);
		FrameWidth = Shared->Width;
		FrameHeight = Shared->Height;
		LastFrameId = Shared->FrameId;
		LastFrameTime = Shared->FrameTime;
		return Frame.Num() == FrameWidth * FrameHeight * 4;
	}

	void UploadPreview()
	{
		if (!Texture.IsValid() || Texture->GetSizeX() != FrameWidth || Texture->GetSizeY() != FrameHeight)
		{
			UTexture2D* Created = UTexture2D::CreateTransient(FrameWidth, FrameHeight, PF_B8G8R8A8);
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
		const int32 Bytes = Frame.Num();
		uint8* Upload = static_cast<uint8*>(FMemory::Malloc(Bytes));
		FMemory::Memcpy(Upload, Frame.GetData(), Bytes);
		FUpdateTextureRegion2D* Region = new FUpdateTextureRegion2D(0, 0, 0, 0, FrameWidth, FrameHeight);
		Texture->UpdateTextureRegions(0, 1, Region, static_cast<uint32>(FrameWidth * 4), 4, Upload,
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
		const uint8* Pixels = Frame.GetData();
		float* Destination = Accum.GetData();
		for (int32 Y = 0; Y < LumaHeight; ++Y)
		{
			const uint8* Row0 = Pixels + static_cast<SIZE_T>(Y * 2) * FrameWidth * 4;
			const uint8* Row1 = Row0 + static_cast<SIZE_T>(FrameWidth) * 4;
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
		if (FrameWidth / 2 != LumaWidth || FrameHeight / 2 != LumaHeight)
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
		if (State == ECameraState::Requesting && Shared.IsValid())
		{
			const int32 Permission = Shared->Permission.load();
			if (Permission == 1)
			{
				StartSession();
			}
			else if (Permission == 0)
			{
				SetError(TEXT("Camera access denied. Allow this app under System Settings > Privacy & Security > Camera, then toggle again"));
			}
		}

		if (State == ECameraState::Starting && Shared.IsValid())
		{
			if (Shared->Running.load())
			{
				State = ECameraState::Running;
				LastFrameSeenAt = Now;
			}
			else if (Shared->StartFailed.load())
			{
				SetError(FString::Printf(TEXT("Camera '%s' failed to start (in use by another app?)"), *SelectedName));
			}
			else if (Now - StartTime > StarCameraConfig::StartTimeoutSeconds)
			{
				SetError(FString::Printf(TEXT("Camera '%s' did not start"), *SelectedName));
			}
		}

		if (State == ECameraState::Running && Shared.IsValid())
		{
			if (Shared->Stopped.load())
			{
				SetError(FString::Printf(TEXT("Camera '%s' stopped (disconnected or interrupted)"), *SelectedName));
				return;
			}
			if (PullFrame())
			{
				LastFrameSeenAt = Now;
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
	const bool bWasEnabled = Impl->Enabled();
	const FString PreviousId = Impl->SelectedId;
	Impl->RefreshDevices();
	if (Impl->DeviceIds.Num() == 0)
	{
		Impl->Message = TEXT("No camera found");
		return;
	}
	const int32 Current = Impl->DeviceIds.IndexOfByKey(Impl->SelectedId);
	// With no previous selection, or one that was unplugged, RefreshDevices already picked a new device.
	const bool bAlreadyChanged = Impl->SelectedId != PreviousId;
	const int32 Next = bAlreadyChanged ? Current : (Current + 1) % Impl->DeviceIds.Num();
	if (Current == Next && !bAlreadyChanged && bWasEnabled)
	{
		return;
	}
	Impl->SelectedId = Impl->DeviceIds[Next];
	Impl->SelectedName = Impl->DeviceNames[Next];
	if (bWasEnabled)
	{
		const bool bWasRunning = Impl->State != ECameraState::Requesting;
		Impl->Teardown();
		if (bWasRunning)
		{
			Impl->Shared = MakeShared<FStarCameraShared, ESPMode::ThreadSafe>();
			Impl->StartSession();
		}
		else
		{
			Impl->Enable();
		}
	}
	else if (Impl->State == ECameraState::Error)
	{
		Impl->State = ECameraState::Off;
		Impl->Message.Reset();
	}
}

void FStarCamera::Toggle()
{
	if (Impl->Enabled())
	{
		Impl->Teardown();
		Impl->Message.Reset();
	}
	else
	{
		Impl->Teardown();
		Impl->Enable();
	}
}

void FStarCamera::Tick()
{
	Impl->Tick();
}

UTexture2D* FStarCamera::Preview() const
{
	// LastFrameId is zero until the current session delivers, which hides the previous device's last frame.
	return Impl->State == ECameraState::Running && Impl->LastFrameId != 0 && Impl->Texture.IsValid() ? Impl->Texture.Get() : nullptr;
}

FString FStarCamera::Status() const
{
	const FString Name = Impl->SelectedName.IsEmpty() ? FString(TEXT("no camera selected")) : Impl->SelectedName;
	FString Text;
	switch (Impl->State)
	{
	case ECameraState::Off:
		Text = FString::Printf(TEXT("Camera off (%s)"), *Name);
		if (!Impl->Message.IsEmpty())
		{
			Text += TEXT(": ") + Impl->Message;
		}
		break;
	case ECameraState::Requesting:
		Text = TEXT("Waiting for camera permission");
		break;
	case ECameraState::Starting:
		Text = FString::Printf(TEXT("Starting %s"), *Name);
		break;
	case ECameraState::Running:
		if (Impl->LastFrameId == 0 || FPlatformTime::Seconds() - Impl->LastFrameSeenAt > StarCameraConfig::FrameStallSeconds)
		{
			Text = FString::Printf(TEXT("%s: waiting for frames"), *Name);
		}
		else
		{
			Text = FString::Printf(TEXT("%s %dx%d"), *Name, Impl->FrameWidth, Impl->FrameHeight);
		}
		break;
	case ECameraState::Error:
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
	if (State.State != ECameraState::Running || State.LastFrameId == 0 || State.FrameWidth < 16 || State.FrameHeight < 16)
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

	State.LumaWidth = State.FrameWidth / 2;
	State.LumaHeight = State.FrameHeight / 2;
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
	Impl->Teardown();
	Impl->ReleaseSessionQueue();
	Impl->Texture.Reset();
	Impl->Message.Reset();
}
