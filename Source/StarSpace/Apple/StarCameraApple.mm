// Unreal's wrapper must come before any Apple framework: it keeps Apple's FVector from colliding with Unreal's.
// Both wrappers exist on both systems, so the system decides which one.
#include <TargetConditionals.h>
#if TARGET_OS_OSX && __has_include("Mac/MacSystemIncludes.h")
#include "Mac/MacSystemIncludes.h"
#elif TARGET_OS_IOS && __has_include("IOS/IOSSystemIncludes.h")
#include "IOS/IOSSystemIncludes.h"
#endif

#include "StarCameraSource.h"

#include <atomic>
#include <cstring>
#include <mutex>

#if TARGET_OS_OSX
#include <dlfcn.h>
#include <libproc.h>
#include <unistd.h>
#endif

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

// State shared with AVFoundation callback threads. A fresh instance is made for every session
// so late callbacks from a torn-down session cannot touch a newer one.
struct StarCameraShared
{
	std::mutex Lock; // guards Newest and Fresh
	StarCameraFrame Newest;
	bool Fresh = false;

	std::atomic<bool> Running{false};
	std::atomic<bool> StartFailed{false};
	std::atomic<bool> Stopped{false};
	std::atomic<bool> Cancelled{false};
};

@interface StarSpaceCameraDelegate : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate>
{
@public
	std::shared_ptr<StarCameraShared> Shared;
}
- (void)sessionStopped:(NSNotification*)Notification;
@end

@implementation StarSpaceCameraDelegate

- (void)captureOutput:(AVCaptureOutput*)CaptureOutput didOutputSampleBuffer:(CMSampleBufferRef)SampleBuffer fromConnection:(AVCaptureConnection*)Connection
{
	const std::shared_ptr<StarCameraShared> Local = Shared;
	if (!Local)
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
	const uint8_t* Base = static_cast<const uint8_t*>(CVPixelBufferGetBaseAddress(Image));
	const size_t FrameWidth = CVPixelBufferGetWidth(Image);
	const size_t FrameHeight = CVPixelBufferGetHeight(Image);
	const size_t Stride = CVPixelBufferGetBytesPerRow(Image);
	if (Base && FrameWidth > 0 && FrameHeight > 0 && FrameWidth <= 8192 && FrameHeight <= 8192 && Stride >= FrameWidth * 4)
	{
		const size_t RowBytes = FrameWidth * 4;
		std::lock_guard<std::mutex> Guard(Local->Lock);
		Local->Newest.Arrived = std::chrono::steady_clock::now();
		Local->Newest.Pixels.resize(RowBytes * FrameHeight);
		uint8_t* Destination = Local->Newest.Pixels.data();
		for (size_t Row = 0; Row < FrameHeight; ++Row)
		{
			std::memcpy(Destination + Row * RowBytes, Base + Row * Stride, RowBytes);
		}
		Local->Newest.Width = static_cast<int>(FrameWidth);
		Local->Newest.Height = static_cast<int>(FrameHeight);
		Local->Fresh = true;
	}
	CVPixelBufferUnlockBaseAddress(Image, kCVPixelBufferLock_ReadOnly);
}

- (void)sessionStopped:(NSNotification*)Notification
{
	const std::shared_ptr<StarCameraShared> Local = Shared;
	if (Local)
	{
		Local->Stopped = true;
	}
}

@end

namespace
{
	constexpr int64_t ReleaseSeconds = 3;
#if TARGET_OS_OSX
	const char* const DeniedText = "Camera access denied. Allow this app under System Settings > Privacy & Security > Camera, then toggle again";
	const char* const RestrictedText = "Camera access is restricted on this Mac";
#else
	const char* const DeniedText = "Camera access denied. Allow this app under Settings > Privacy & Security > Camera, then toggle again";
	const char* const RestrictedText = "Camera access is restricted on this iPad";
#endif

	std::string ToText(NSString* Value)
	{
		const char* const Text = Value.UTF8String;
		return Text ? Text : "";
	}

	bool IsNonEmptyCFString(CFTypeRef Value)
	{
		return Value && CFGetTypeID(Value) == CFStringGetTypeID() && CFStringGetLength(static_cast<CFStringRef>(Value)) > 0;
	}

#if TARGET_OS_OSX
	// macOS kills a process that requests the camera when the process it holds responsible has no
	// usage description. That is this app when opened from Finder or `open`, but the launching
	// terminal or tool when the binary is executed directly. OutLauncher is set only in that case.
	bool DeclaresCameraUsage(std::string& OutLauncher)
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

		OutLauncher = "another process";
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
		OutLauncher = ToText(BundlePath.lastPathComponent);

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
#else
	// iOS kills an app that requests the camera without a usage description.
	bool DeclaresCameraUsage(std::string&)
	{
		return IsNonEmptyCFString(CFBundleGetValueForInfoDictionaryKey(CFBundleGetMainBundle(), CFSTR("NSCameraUsageDescription")));
	}
#endif

	/** The camera with this Id, or the one after it. The first camera if this one is gone. An empty Id when there is none. */
	StarCameraDevice Choose(const std::string& Id, bool Next)
	{
		std::vector<StarCameraDevice> Found;
		NSArray<AVCaptureDeviceType>* Types = @[AVCaptureDeviceTypeBuiltInWideAngleCamera, AVCaptureDeviceTypeExternal, AVCaptureDeviceTypeContinuityCamera];
		AVCaptureDeviceDiscoverySession* Discovery = [AVCaptureDeviceDiscoverySession discoverySessionWithDeviceTypes:Types mediaType:AVMediaTypeVideo position:AVCaptureDevicePositionUnspecified];
		size_t Index = 0;
		bool Known = false;
		for (AVCaptureDevice* Candidate in Discovery.devices)
		{
			const std::string CandidateId = ToText(Candidate.uniqueID);
			bool Listed = CandidateId.empty();
			for (const StarCameraDevice& Other : Found)
			{
				Listed = Listed || Other.Id == CandidateId;
			}
			if (Listed)
			{
				continue;
			}
			if (CandidateId == Id)
			{
				Index = Found.size();
				Known = true;
			}
			Found.push_back({CandidateId, ToText(Candidate.localizedName)});
		}
		if (Found.empty())
		{
			return {};
		}
		return Found[Known && Next ? (Index + 1) % Found.size() : Index];
	}
}

struct StarCameraSource::Impl
{
	State Now = State::Off;
	std::string Reason;
	StarCameraDevice Chosen;

	// The person's answer: -1 until there is one. What to open then is kept beside it.
	std::shared_ptr<std::atomic<int>> Permission;
	std::string WantedId;
	bool WantedNext = false;

	std::shared_ptr<StarCameraShared> Shared;
	AVCaptureSession* Session = nil;
	AVCaptureDeviceInput* Input = nil;
	AVCaptureVideoDataOutput* Output = nil;
	AVCaptureDevice* Device = nil;
	StarSpaceCameraDelegate* Delegate = nil;
	// Shared by successive sessions so a new one starts only after the previous one has stopped.
	dispatch_queue_t SessionQueue = nullptr;
	dispatch_queue_t VideoQueue = nullptr;

	bool HasSession() const { return Now == State::Starting || Now == State::Running; }

	void Fail(const std::string& Why)
	{
		Teardown();
		Now = State::Failed;
		Reason = Why;
	}

	void AskForPermission(const std::string& Id, bool Next)
	{
		std::string Launcher;
		if (!DeclaresCameraUsage(Launcher))
		{
			Fail(Launcher.empty()
				? "Camera unavailable: this app's Info.plist has no NSCameraUsageDescription"
				: "Camera unavailable: launched by '" + Launcher + "', which has no NSCameraUsageDescription. Launch from Finder or with 'open'");
			return;
		}
		switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo])
		{
		case AVAuthorizationStatusAuthorized:
			StartSession(Id, Next);
			break;
		case AVAuthorizationStatusNotDetermined:
		{
			Now = State::AwaitingPermission;
			WantedId = Id;
			WantedNext = Next;
			Permission = std::make_shared<std::atomic<int>>(-1);
			const std::shared_ptr<std::atomic<int>> Answer = Permission;
			[AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL bGranted) {
				*Answer = bGranted ? 1 : 0;
			}];
			break;
		}
		case AVAuthorizationStatusDenied:
			Fail(DeniedText);
			break;
		case AVAuthorizationStatusRestricted:
		default:
			Fail(RestrictedText);
			break;
		}
	}

	void StartSession(const std::string& Id, bool Next)
	{
		const StarCameraDevice Choice = Choose(Id, Next);
		if (HasSession() && !Choice.Id.empty() && Choice.Id == Chosen.Id)
		{
			return; // there is no other camera
		}
		Teardown();
		Chosen = Choice;
		if (Chosen.Id.empty())
		{
			Fail("No camera found");
			return;
		}
		AVCaptureDevice* Selected = [AVCaptureDevice deviceWithUniqueID:[NSString stringWithUTF8String:Chosen.Id.c_str()]];
		if (!Selected)
		{
			Fail("Camera '" + Chosen.Name + "' is no longer available");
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
			Fail("Cannot open '" + Chosen.Name + "': " + ToText(InputError.localizedDescription));
			return;
		}

		Shared = std::make_shared<StarCameraShared>();
		Session = [[AVCaptureSession alloc] init];
		[Session beginConfiguration];
		if (![Session canAddInput:Input])
		{
			[Session commitConfiguration];
			Fail("Camera '" + Chosen.Name + "' is busy or unsupported");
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
			Fail("Camera output unsupported");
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
		const std::shared_ptr<StarCameraShared> StartingShared = Shared;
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
		Now = State::Starting;
	}

	// Never blocks: startRunning and stopRunning can take seconds, or hang with a faulty device.
	void Teardown()
	{
		if (Shared)
		{
			Shared->Cancelled = true;
		}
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
		Shared.reset();
		Permission.reset();
		Reason.clear();
		Now = State::Off;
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
		dispatch_semaphore_wait(Drained, dispatch_time(DISPATCH_TIME_NOW, ReleaseSeconds * static_cast<int64_t>(NSEC_PER_SEC)));
		STAR_DISPATCH_RELEASE(Drained);
		STAR_DISPATCH_RELEASE(SessionQueue);
	}

	/** Takes in what the other threads have reported. */
	void Update()
	{
		if (Now == State::AwaitingPermission && *Permission >= 0)
		{
			if (*Permission == 1)
			{
				StartSession(WantedId, WantedNext);
			}
			else
			{
				Fail(DeniedText);
			}
		}
		if (Now == State::Starting)
		{
			if (Shared->Running)
			{
				Now = State::Running;
			}
			else if (Shared->StartFailed)
			{
				Fail("Camera '" + Chosen.Name + "' failed to start (in use by another app?)");
			}
		}
		if (Now == State::Running && Shared->Stopped)
		{
			Fail("Camera '" + Chosen.Name + "' stopped (disconnected or interrupted)");
		}
	}
};

StarCameraSource::StarCameraSource()
	: Self(new Impl)
{
}

StarCameraSource::~StarCameraSource()
{
	Close();
	Self->ReleaseSessionQueue();
}

void StarCameraSource::Open(const std::string& Id, bool Next)
{
	@autoreleasepool
	{
		if (Self->HasSession())
		{
			Self->StartSession(Id, Next); // permission is known
			return;
		}
		Self->Teardown();
		Self->AskForPermission(Id, Next);
	}
}

void StarCameraSource::Close()
{
	@autoreleasepool
	{
		Self->Teardown();
	}
}

bool StarCameraSource::Next(StarCameraDevice& Camera)
{
	@autoreleasepool
	{
		Camera = Choose(Camera.Id, true);
	}
	return true;
}

StarCameraSource::State StarCameraSource::Poll() const
{
	@autoreleasepool
	{
		Self->Update();
	}
	return Self->Now;
}

StarCameraDevice StarCameraSource::Device() const
{
	return Self->Chosen;
}

bool StarCameraSource::TakeFrame(StarCameraFrame& InOutFrame)
{
	if (!Self->Shared)
	{
		return false;
	}
	std::lock_guard<std::mutex> Guard(Self->Shared->Lock);
	if (!Self->Shared->Fresh)
	{
		return false;
	}
	std::swap(InOutFrame, Self->Shared->Newest);
	Self->Shared->Fresh = false;
	return true;
}

std::string StarCameraSource::Error() const
{
	return Self->Reason;
}
