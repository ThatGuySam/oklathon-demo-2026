#include "StarRecorder.h"

#include "Containers/Ticker.h"
#include "Engine/Engine.h"
#include "Engine/GameEngine.h"
#include "Engine/GameViewportClient.h"
#include "Framework/Application/SlateApplication.h"
#include "FrameGrabber.h"
#include "HAL/CriticalSection.h"
#include "HAL/Event.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "HAL/Runnable.h"
#include "HAL/RunnableThread.h"
#include "Logging/LogMacros.h"
#include "Math/UnrealMathUtility.h"
#include "Misc/DateTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/ScopeLock.h"
#include "PixelFormat.h"
#include "RenderingThread.h"
#include "Slate/SceneViewport.h"
#include "Widgets/SViewport.h"

#include <atomic>

#if PLATFORM_MAC
#include <crt_externs.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

DEFINE_LOG_CATEGORY_STATIC(LogStarRecorder, Log, All);

namespace StarRecorderPrivate
{
	constexpr int32 FramesPerSecond = 30;
	constexpr int32 MaxQueuedFrames = 8;
	constexpr int32 GrabberSurfaces = 3;
	constexpr double DrainTimeoutSeconds = 1.5;
	constexpr double EncoderExitTimeoutSeconds = 60.0;
	constexpr double EncoderInterruptTimeoutSeconds = 5.0;
	constexpr double ShutdownTimeoutSeconds = 30.0;
	const TCHAR* const FfmpegPath = TEXT("/opt/homebrew/bin/ffmpeg");

	static_assert(sizeof(FColor) == 4, "FColor must be 4 bytes for raw BGRA piping");

	struct FPayload : public IFramePayload
	{
		int64 FrameIndex = 0;
	};

	struct FQueuedFrame
	{
		int64 FrameIndex = 0;
		TArray<FColor> Pixels;
	};

	FString FormatClock(double Seconds)
	{
		const int64 Whole = static_cast<int64>(FMath::Max(0.0, Seconds));
		return FString::Printf(TEXT("%02lld:%02lld"), static_cast<long long>(Whole / 60), static_cast<long long>(Whole % 60));
	}

	FString LastLogLine(const FString& LogFile)
	{
		FString Text;
		if (!FFileHelper::LoadFileToString(Text, *LogFile))
		{
			return FString();
		}
		TArray<FString> Lines;
		Text.ParseIntoArrayLines(Lines, true);
		for (int32 LineIndex = Lines.Num() - 1; LineIndex >= 0; --LineIndex)
		{
			const FString Trimmed = Lines[LineIndex].TrimStartAndEnd();
			if (!Trimmed.IsEmpty())
			{
				return Trimmed.Left(240);
			}
		}
		return FString();
	}

	FString SanitizeLabel(const FString& Label)
	{
		FString Safe = FPaths::MakeValidFileName(Label.TrimStartAndEnd(), TEXT('_'));
		Safe.ReplaceInline(TEXT(" "), TEXT("_"));
		Safe.ReplaceInline(TEXT("."), TEXT("_"));
		Safe = Safe.Left(48);
		return Safe.IsEmpty() ? FString(TEXT("Capture")) : Safe;
	}

	TSharedPtr<FSceneViewport> FindSceneViewport(UGameViewportClient* ViewportClient)
	{
		FSceneViewport* const Expected = ViewportClient->GetGameViewport();
		if (!Expected)
		{
			return nullptr;
		}

		if (const TSharedPtr<SViewport> Widget = ViewportClient->GetGameViewportWidget())
		{
			if (const TSharedPtr<ISlateViewport> Interface = Widget->GetViewportInterface().Pin())
			{
				TSharedPtr<FSceneViewport> Scene = StaticCastSharedPtr<FSceneViewport>(Interface);
				if (Scene.Get() == Expected)
				{
					return Scene;
				}
			}
		}

		if (UGameEngine* const GameEngine = Cast<UGameEngine>(GEngine))
		{
			if (GameEngine->SceneViewport.Get() == Expected)
			{
				return GameEngine->SceneViewport;
			}
		}
		return nullptr;
	}
}

// Owns the ffmpeg child process and feeds it raw BGRA frames on its own thread.
class FStarRecorderWriter final : public FRunnable
{
public:
	FStarRecorderWriter(const FString& InFinalPath, FIntPoint InSize, int32 InFps)
		: FinalPath(InFinalPath)
		, PartPath(InFinalPath + TEXT(".part"))
		, LogPath(FPaths::ChangeExtension(InFinalPath, TEXT("ffmpeg.log")))
		, Size(InSize)
		, Fps(InFps)
	{
	}

	virtual ~FStarRecorderWriter() override
	{
		if (Thread)
		{
			Abort();
			Join();
		}
		if (WakeEvent)
		{
			FPlatformProcess::ReturnSynchEventToPool(WakeEvent);
			WakeEvent = nullptr;
		}
	}

	bool Launch(FString& OutError)
	{
#if PLATFORM_MAC
		if (!SpawnEncoder(OutError))
		{
			return false;
		}
		WakeEvent = FPlatformProcess::GetSynchEventFromPool(false);
		Thread = FRunnableThread::Create(this, TEXT("StarRecorderWriter"), 0, TPri_Normal);
		if (!Thread)
		{
			KillEncoder(SIGKILL);
			CloseStdin();
			int32 IgnoredExit = 0;
			WaitEncoder(EncoderShortWait, IgnoredExit);
			IFileManager::Get().Delete(*PartPath, false, true, true);
			OutError = TEXT("Could not start the recorder writer thread");
			return false;
		}
		return true;
#else
		OutError = TEXT("Recording is only implemented on macOS");
		return false;
#endif
	}

	// Returns false when the queue is full; the frame is dropped and later filled by duplication.
	bool Enqueue(StarRecorderPrivate::FQueuedFrame&& Frame)
	{
		{
			FScopeLock QueueLock(&Lock);
			if (bFinishRequested || Queue.Num() >= StarRecorderPrivate::MaxQueuedFrames)
			{
				return false;
			}
			Queue.Add(MoveTemp(Frame));
		}
		WakeEvent->Trigger();
		return true;
	}

	void Finish(int64 InTotalFrames)
	{
		{
			FScopeLock QueueLock(&Lock);
			bFinishRequested = true;
			RequestedTotal = InTotalFrames;
		}
		if (WakeEvent)
		{
			WakeEvent->Trigger();
		}
	}

	void Abort()
	{
		bAbortRequested.store(true);
#if PLATFORM_MAC
		KillEncoder(SIGKILL);
#endif
		if (WakeEvent)
		{
			WakeEvent->Trigger();
		}
	}

	void Join()
	{
		if (Thread)
		{
			Thread->WaitForCompletion();
			delete Thread;
			Thread = nullptr;
		}
	}

	bool IsDone() const
	{
		FScopeLock ResultLock(&Lock);
		return bDone;
	}

	FString ResultMessage() const
	{
		FScopeLock ResultLock(&Lock);
		return Message;
	}

	virtual uint32 Run() override
	{
#if PLATFORM_MAC
		for (;;)
		{
			WakeEvent->Wait(100);

			TArray<StarRecorderPrivate::FQueuedFrame> Batch;
			bool bFinish = false;
			int64 Total = 0;
			{
				FScopeLock QueueLock(&Lock);
				Batch = MoveTemp(Queue);
				Queue.Reset();
				bFinish = bFinishRequested;
				Total = RequestedTotal;
			}

			if (bAbortRequested.load())
			{
				Discard(TEXT("Recording aborted"));
				return 0;
			}

			for (StarRecorderPrivate::FQueuedFrame& Frame : Batch)
			{
				if (!Consume(Frame))
				{
					return 0;
				}
			}

			if (bFinish)
			{
				Finalize(Total);
				return 0;
			}
		}
#else
		return 0;
#endif
	}

private:
	static constexpr double EncoderShortWait = 2.0;

	void Complete(bool bSucceeded, const FString& InMessage)
	{
		if (bSucceeded)
		{
			UE_LOG(LogStarRecorder, Log, TEXT("%s"), *InMessage);
		}
		else
		{
			UE_LOG(LogStarRecorder, Warning, TEXT("%s"), *InMessage);
		}
		FScopeLock ResultLock(&Lock);
		Message = InMessage;
		bDone = true;
	}

#if PLATFORM_MAC
	bool SpawnEncoder(FString& OutError)
	{
		const FString SizeArg = FString::Printf(TEXT("%dx%d"), Size.X, Size.Y);
		const FString RateArg = FString::Printf(TEXT("%d"), Fps);
		const TArray<FString> Args = {
			StarRecorderPrivate::FfmpegPath,
			TEXT("-hide_banner"), TEXT("-loglevel"), TEXT("warning"), TEXT("-y"),
			TEXT("-f"), TEXT("rawvideo"), TEXT("-pix_fmt"), TEXT("bgra"),
			TEXT("-video_size"), SizeArg, TEXT("-framerate"), RateArg,
			TEXT("-i"), TEXT("pipe:0"),
			TEXT("-an"),
			TEXT("-vf"), TEXT("scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"),
			TEXT("-c:v"), TEXT("libx264"), TEXT("-preset"), TEXT("veryfast"), TEXT("-crf"), TEXT("18"),
			TEXT("-pix_fmt"), TEXT("yuv420p"),
			TEXT("-colorspace"), TEXT("bt709"), TEXT("-color_primaries"), TEXT("bt709"),
			TEXT("-color_trc"), TEXT("bt709"), TEXT("-color_range"), TEXT("tv"),
			TEXT("-r"), RateArg,
			TEXT("-movflags"), TEXT("+faststart"),
			TEXT("-f"), TEXT("mp4"),
			PartPath
		};

		TArray<TArray<ANSICHAR>> ArgStorage;
		ArgStorage.Reserve(Args.Num());
		for (const FString& Arg : Args)
		{
			const FTCHARToUTF8 Converted(*Arg);
			TArray<ANSICHAR>& Buffer = ArgStorage.AddDefaulted_GetRef();
			Buffer.Append(Converted.Get(), Converted.Length());
			Buffer.Add('\0');
		}
		TArray<char*> Argv;
		Argv.Reserve(ArgStorage.Num() + 1);
		for (TArray<ANSICHAR>& Buffer : ArgStorage)
		{
			Argv.Add(Buffer.GetData());
		}
		Argv.Add(nullptr);

		const FTCHARToUTF8 LogUtf8(*LogPath);

		int PipeFds[2] = { -1, -1 };
		if (::pipe(PipeFds) != 0)
		{
			OutError = FString::Printf(TEXT("pipe() failed: %s"), UTF8_TO_TCHAR(::strerror(errno)));
			return false;
		}
		::fcntl(PipeFds[0], F_SETFD, FD_CLOEXEC);
		::fcntl(PipeFds[1], F_SETFD, FD_CLOEXEC);
		::fcntl(PipeFds[1], F_SETNOSIGPIPE, 1);

		posix_spawn_file_actions_t Actions;
		posix_spawn_file_actions_init(&Actions);
		posix_spawn_file_actions_adddup2(&Actions, PipeFds[0], STDIN_FILENO);
		posix_spawn_file_actions_addopen(&Actions, STDOUT_FILENO, "/dev/null", O_WRONLY, 0);
		posix_spawn_file_actions_addopen(&Actions, STDERR_FILENO, LogUtf8.Get(), O_WRONLY | O_CREAT | O_TRUNC, 0644);

		posix_spawnattr_t Attributes;
		posix_spawnattr_init(&Attributes);
		sigset_t DefaultSignals;
		sigemptyset(&DefaultSignals);
		sigaddset(&DefaultSignals, SIGPIPE);
		sigaddset(&DefaultSignals, SIGINT);
		sigaddset(&DefaultSignals, SIGTERM);
		posix_spawnattr_setsigdefault(&Attributes, &DefaultSignals);
		sigset_t EmptyMask;
		sigemptyset(&EmptyMask);
		posix_spawnattr_setsigmask(&Attributes, &EmptyMask);
		posix_spawnattr_setpgroup(&Attributes, 0);
		posix_spawnattr_setflags(&Attributes, static_cast<short>(POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETPGROUP));

		pid_t ChildPid = -1;
		const int SpawnResult = ::posix_spawn(&ChildPid, Argv[0], &Actions, &Attributes, Argv.GetData(), *_NSGetEnviron());

		posix_spawn_file_actions_destroy(&Actions);
		posix_spawnattr_destroy(&Attributes);
		::close(PipeFds[0]);

		if (SpawnResult != 0)
		{
			::close(PipeFds[1]);
			OutError = FString::Printf(TEXT("Could not launch ffmpeg: %s"), UTF8_TO_TCHAR(::strerror(SpawnResult)));
			return false;
		}

		FScopeLock ProcessLock(&Lock);
		EncoderPid = ChildPid;
		StdinFd = PipeFds[1];
		bReaped = false;
		return true;
	}

	void KillEncoder(int Signal)
	{
		FScopeLock ProcessLock(&Lock);
		if (EncoderPid > 0 && !bReaped)
		{
			::kill(EncoderPid, Signal);
		}
	}

	void CloseStdin()
	{
		if (StdinFd >= 0)
		{
			::close(StdinFd);
			StdinFd = -1;
		}
	}

	// Polls until the encoder exits; escalates to SIGINT then SIGKILL after the timeout.
	bool WaitEncoder(double TimeoutSeconds, int32& OutExitCode)
	{
		OutExitCode = -1;
		const double Begin = FPlatformTime::Seconds();
		bool bInterrupted = false;
		bool bKilled = false;
		for (;;)
		{
			{
				FScopeLock ProcessLock(&Lock);
				if (EncoderPid <= 0 || bReaped)
				{
					return false;
				}
				int WaitStatus = 0;
				const pid_t Result = ::waitpid(EncoderPid, &WaitStatus, WNOHANG);
				if (Result == EncoderPid)
				{
					bReaped = true;
					if (WIFEXITED(WaitStatus))
					{
						OutExitCode = WEXITSTATUS(WaitStatus);
						return true;
					}
					OutExitCode = WIFSIGNALED(WaitStatus) ? 128 + WTERMSIG(WaitStatus) : -1;
					return false;
				}
				if (Result < 0 && errno != EINTR)
				{
					bReaped = true;
					return false;
				}
			}

			const double Waited = FPlatformTime::Seconds() - Begin;
			if (!bInterrupted && Waited > TimeoutSeconds)
			{
				UE_LOG(LogStarRecorder, Warning, TEXT("ffmpeg did not exit in time; interrupting"));
				KillEncoder(SIGINT);
				bInterrupted = true;
			}
			else if (!bKilled && Waited > TimeoutSeconds + StarRecorderPrivate::EncoderInterruptTimeoutSeconds)
			{
				KillEncoder(SIGKILL);
				bKilled = true;
			}
			FPlatformProcess::Sleep(0.01f);
		}
	}

	bool WriteBytes(const uint8* Data, int64 NumBytes)
	{
		const uint8* Cursor = Data;
		int64 Remaining = NumBytes;
		while (Remaining > 0)
		{
			if (bAbortRequested.load())
			{
				WriteError = TEXT("aborted");
				return false;
			}
			const size_t Chunk = static_cast<size_t>(FMath::Min<int64>(Remaining, 1 << 20));
			const ssize_t Wrote = ::write(StdinFd, Cursor, Chunk);
			if (Wrote < 0)
			{
				if (errno == EINTR)
				{
					continue;
				}
				WriteError = UTF8_TO_TCHAR(::strerror(errno));
				return false;
			}
			Cursor += Wrote;
			Remaining -= Wrote;
		}
		return true;
	}

	bool WriteFrame(const TArray<FColor>& Pixels)
	{
		if (!WriteBytes(reinterpret_cast<const uint8*>(Pixels.GetData()), static_cast<int64>(Pixels.Num()) * sizeof(FColor)))
		{
			return false;
		}
		++NextIndex;
		return true;
	}

	bool Consume(StarRecorderPrivate::FQueuedFrame& Frame)
	{
		if (Frame.FrameIndex < NextIndex || Frame.Pixels.Num() != Size.X * Size.Y)
		{
			return true;
		}
		const TArray<FColor>& Fill = LastPixels.Num() > 0 ? LastPixels : Frame.Pixels;
		while (NextIndex < Frame.FrameIndex)
		{
			if (!WriteFrame(Fill))
			{
				FailWrite();
				return false;
			}
		}
		if (!WriteFrame(Frame.Pixels))
		{
			FailWrite();
			return false;
		}
		LastPixels = MoveTemp(Frame.Pixels);
		return true;
	}

	void FailWrite()
	{
		if (bAbortRequested.load())
		{
			Discard(TEXT("Recording aborted"));
			return;
		}
		CloseStdin();
		int32 ExitCode = 0;
		WaitEncoder(EncoderShortWait, ExitCode);
		IFileManager::Get().Delete(*PartPath, false, true, true);
		const FString Detail = StarRecorderPrivate::LastLogLine(LogPath);
		Complete(false, FString::Printf(TEXT("Recording failed writing to ffmpeg (%s)%s%s. Log: %s"),
			*WriteError, Detail.IsEmpty() ? TEXT("") : TEXT(": "), *Detail, *LogPath));
	}

	void Discard(const FString& Reason)
	{
		KillEncoder(SIGKILL);
		CloseStdin();
		int32 ExitCode = 0;
		WaitEncoder(EncoderShortWait, ExitCode);
		IFileManager::Get().Delete(*PartPath, false, true, true);
		Complete(false, Reason);
	}

	void Finalize(int64 Total)
	{
		if (LastPixels.Num() == 0)
		{
			Discard(TEXT("Recording failed: no frames were captured"));
			return;
		}
		while (NextIndex < Total)
		{
			if (!WriteFrame(LastPixels))
			{
				FailWrite();
				return;
			}
		}
		CloseStdin();

		int32 ExitCode = -1;
		const bool bExited = WaitEncoder(StarRecorderPrivate::EncoderExitTimeoutSeconds, ExitCode);
		if (!bExited || ExitCode != 0)
		{
			IFileManager::Get().Delete(*PartPath, false, true, true);
			const FString Detail = StarRecorderPrivate::LastLogLine(LogPath);
			Complete(false, FString::Printf(TEXT("ffmpeg failed (exit %d)%s%s. Log: %s"),
				ExitCode, Detail.IsEmpty() ? TEXT("") : TEXT(": "), *Detail, *LogPath));
			return;
		}

		if (IFileManager::Get().FileSize(*PartPath) <= 0)
		{
			Complete(false, FString::Printf(TEXT("ffmpeg produced no output. Log: %s"), *LogPath));
			return;
		}

		const FTCHARToUTF8 FromUtf8(*PartPath);
		const FTCHARToUTF8 ToUtf8(*FinalPath);
		if (::rename(FromUtf8.Get(), ToUtf8.Get()) != 0)
		{
			Complete(false, FString::Printf(TEXT("Could not rename %s: %s"), *PartPath, UTF8_TO_TCHAR(::strerror(errno))));
			return;
		}
		IFileManager::Get().Delete(*LogPath, false, true, true);

		Complete(true, FString::Printf(TEXT("Saved %s (%s, %lld frames)"),
			*FPaths::GetCleanFilename(FinalPath),
			*StarRecorderPrivate::FormatClock(static_cast<double>(NextIndex) / Fps),
			static_cast<long long>(NextIndex)));
	}
#endif

	const FString FinalPath;
	const FString PartPath;
	const FString LogPath;
	const FIntPoint Size;
	const int32 Fps;

	FEvent* WakeEvent = nullptr;
	FRunnableThread* Thread = nullptr;
	std::atomic<bool> bAbortRequested { false };

	mutable FCriticalSection Lock;
	TArray<StarRecorderPrivate::FQueuedFrame> Queue;
	bool bFinishRequested = false;
	int64 RequestedTotal = 0;
	int32 EncoderPid = -1;
	bool bReaped = true;
	bool bDone = false;
	FString Message;

	// Worker-thread only.
	int32 StdinFd = -1;
	int64 NextIndex = 0;
	TArray<FColor> LastPixels;
	FString WriteError;
};

FStarRecorder::FStarRecorder()
	: LastMessage(TEXT("Recorder idle"))
{
}

FStarRecorder::~FStarRecorder()
{
	Shutdown();
}

void FStarRecorder::Start(UGameViewportClient* Viewport, const FString& Label)
{
	using namespace StarRecorderPrivate;

	if (State == EState::Recording)
	{
		return;
	}
	if (State != EState::Idle)
	{
		LastMessage = TEXT("Still finalizing the previous recording");
		return;
	}
	if (!Viewport)
	{
		Fail(TEXT("no game viewport"));
		return;
	}
	if (!FSlateApplication::IsInitialized())
	{
		Fail(TEXT("Slate is not initialized"));
		return;
	}
	const TSharedPtr<FSceneViewport> SceneViewport = FindSceneViewport(Viewport);
	if (!SceneViewport.IsValid())
	{
		Fail(TEXT("game scene viewport unavailable"));
		return;
	}

	const FIntPoint ViewSize = SceneViewport->GetSizeXY();
	const FIntPoint EvenSize(ViewSize.X & ~1, ViewSize.Y & ~1);
	if (EvenSize.X < 16 || EvenSize.Y < 16)
	{
		Fail(FString::Printf(TEXT("viewport too small (%dx%d)"), ViewSize.X, ViewSize.Y));
		return;
	}
	if (!FPaths::FileExists(FfmpegPath))
	{
		Fail(FString::Printf(TEXT("ffmpeg not found at %s"), FfmpegPath));
		return;
	}

	const FString Directory = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir() / TEXT("Movies"));
	if (!IFileManager::Get().MakeDirectory(*Directory, true))
	{
		Fail(FString::Printf(TEXT("cannot create %s"), *Directory));
		return;
	}
	const FString Stamp = FDateTime::Now().ToString(TEXT("%Y%m%d-%H%M%S-%s"));
	const FString Path = Directory / FString::Printf(TEXT("StarSpace_%s_%s.mp4"), *SanitizeLabel(Label), *Stamp);

	TUniquePtr<FStarRecorderWriter> NewWriter = MakeUnique<FStarRecorderWriter>(Path, EvenSize, FramesPerSecond);
	FString LaunchError;
	if (!NewWriter->Launch(LaunchError))
	{
		Fail(LaunchError);
		return;
	}

	Writer = MoveTemp(NewWriter);
	Grabber = MakeUnique<FFrameGrabber>(SceneViewport.ToSharedRef(), EvenSize, PF_B8G8R8A8, GrabberSurfaces);
	Grabber->StartCapturingFrames();

	CapturedViewport = SceneViewport;
	ViewportSize = ViewSize;
	FrameSize = EvenSize;
	OutputPath = Path;
	StartSeconds = FPlatformTime::Seconds();
	StopSeconds = StartSeconds;
	PendingRequests = 0;
	NextRequestIndex = 0;
	TotalFrames = 0;
	CapturedFrames = 0;
	DroppedFrames = 0;
	State = EState::Recording;
	LastMessage.Reset();

	UE_LOG(LogStarRecorder, Log, TEXT("Recording %dx%d @%d fps to %s"), EvenSize.X, EvenSize.Y, FramesPerSecond, *Path);
	RequestFrame(StartSeconds);
	RegisterTicker();
}

void FStarRecorder::Stop()
{
	if (State != EState::Recording)
	{
		return;
	}
	StopSeconds = FPlatformTime::Seconds();
	PumpFrames();
	TotalFrames = FMath::Max<int64>(1, static_cast<int64>(FMath::FloorToDouble((StopSeconds - StartSeconds) * StarRecorderPrivate::FramesPerSecond)));
	if (Grabber.IsValid() && Grabber->IsCapturingFrames())
	{
		Grabber->StopCapturingFrames();
	}
	DrainStartSeconds = StopSeconds;
	State = EState::Draining;
}

bool FStarRecorder::Recording() const
{
	return State == EState::Recording;
}

FString FStarRecorder::Status() const
{
	switch (State)
	{
	case EState::Recording:
		return FString::Printf(TEXT("REC %s  %dx%d @%d fps  %lld captured, %lld dropped"),
			*StarRecorderPrivate::FormatClock(FPlatformTime::Seconds() - StartSeconds),
			FrameSize.X, FrameSize.Y, StarRecorderPrivate::FramesPerSecond,
			static_cast<long long>(CapturedFrames), static_cast<long long>(DroppedFrames));
	case EState::Draining:
	case EState::Finalizing:
		return FString::Printf(TEXT("Finalizing %s (%s)"),
			*FPaths::GetCleanFilename(OutputPath),
			*StarRecorderPrivate::FormatClock(StopSeconds - StartSeconds));
	case EState::Idle:
	default:
		return LastMessage;
	}
}

void FStarRecorder::Shutdown()
{
	if (State == EState::Recording)
	{
		Stop();
	}
	if (State == EState::Draining)
	{
		PumpFrames();
		ReleaseGrabber();
		Writer->Finish(TotalFrames);
		State = EState::Finalizing;
	}
	ReleaseGrabber();
	if (Writer.IsValid())
	{
		UE_LOG(LogStarRecorder, Log, TEXT("Waiting for recording to finalize"));
		const double WaitStart = FPlatformTime::Seconds();
		while (!Writer->IsDone())
		{
			if (FPlatformTime::Seconds() - WaitStart > StarRecorderPrivate::ShutdownTimeoutSeconds)
			{
				// Killing ffmpeg also releases a writer blocked on a full pipe.
				Writer->Abort();
				break;
			}
			FPlatformProcess::Sleep(0.01f);
		}
		CollectWriterResult();
	}
	State = EState::Idle;
	UnregisterTicker();
}

bool FStarRecorder::TickRecorder(float DeltaSeconds)
{
	const double NowSeconds = FPlatformTime::Seconds();

	switch (State)
	{
	case EState::Recording:
		if (Writer->IsDone())
		{
			ReleaseGrabber();
			CollectWriterResult();
			State = EState::Idle;
			break;
		}
		if (const TSharedPtr<FSceneViewport> Current = CapturedViewport.Pin(); !Current.IsValid() || Current->GetSizeXY() != ViewportSize)
		{
			UE_LOG(LogStarRecorder, Warning, TEXT("Viewport resized or closed; ending the recording"));
			Stop();
			break;
		}
		PumpFrames();
		RequestFrame(NowSeconds);
		break;

	case EState::Draining:
		PumpFrames();
		if (!Grabber.IsValid() || !Grabber->HasOutstandingFrames() || NowSeconds - DrainStartSeconds > StarRecorderPrivate::DrainTimeoutSeconds)
		{
			ReleaseGrabber();
			Writer->Finish(TotalFrames);
			State = EState::Finalizing;
		}
		break;

	case EState::Finalizing:
		if (Writer->IsDone())
		{
			CollectWriterResult();
			State = EState::Idle;
		}
		break;

	case EState::Idle:
	default:
		break;
	}

	if (State == EState::Idle)
	{
		bTickerRegistered = false;
		TickerHandle.Reset();
		return false;
	}
	return true;
}

void FStarRecorder::RequestFrame(double NowSeconds)
{
	// The grabber serves one request per present, oldest first. Without this cap, requests made
	// while the window is not presenting would later stamp new images with old frame indices.
	if (!Grabber.IsValid() || PendingRequests >= StarRecorderPrivate::GrabberSurfaces)
	{
		return;
	}
	const int64 TargetIndex = static_cast<int64>(FMath::FloorToDouble((NowSeconds - StartSeconds) * StarRecorderPrivate::FramesPerSecond));
	if (TargetIndex < NextRequestIndex)
	{
		return;
	}
	TSharedRef<StarRecorderPrivate::FPayload, ESPMode::ThreadSafe> Payload = MakeShared<StarRecorderPrivate::FPayload, ESPMode::ThreadSafe>();
	Payload->FrameIndex = TargetIndex;
	Grabber->CaptureThisFrame(Payload);
	++PendingRequests;
	NextRequestIndex = TargetIndex + 1;
}

void FStarRecorder::PumpFrames()
{
	if (!Grabber.IsValid() || !Writer.IsValid())
	{
		return;
	}
	TArray<FCapturedFrameData> Frames = Grabber->GetCapturedFrames();
	// Resync to zero when nothing is outstanding, so a failed readback cannot leak a request slot.
	PendingRequests = Grabber->HasOutstandingFrames() ? FMath::Max(0, PendingRequests - Frames.Num()) : 0;
	for (FCapturedFrameData& Frame : Frames)
	{
		const StarRecorderPrivate::FPayload* const Payload = static_cast<const StarRecorderPrivate::FPayload*>(Frame.Payload.Get());
		if (!Payload || Frame.BufferSize != FrameSize || Frame.ColorBuffer.Num() != FrameSize.X * FrameSize.Y)
		{
			++DroppedFrames;
			continue;
		}
		StarRecorderPrivate::FQueuedFrame Queued;
		Queued.FrameIndex = Payload->FrameIndex;
		Queued.Pixels = MoveTemp(Frame.ColorBuffer);
		if (Writer->Enqueue(MoveTemp(Queued)))
		{
			++CapturedFrames;
		}
		else
		{
			++DroppedFrames;
		}
	}
}

void FStarRecorder::ReleaseGrabber()
{
	if (!Grabber.IsValid())
	{
		return;
	}
	if (Grabber->IsCapturingFrames())
	{
		Grabber->StopCapturingFrames();
	}
	// Queued render commands hold a raw pointer to the grabber; run them before destroying it.
	FlushRenderingCommands();
	Grabber->Shutdown();
	Grabber.Reset();
}

void FStarRecorder::CollectWriterResult()
{
	Writer->Join();
	LastMessage = Writer->ResultMessage();
	if (LastMessage.IsEmpty())
	{
		LastMessage = TEXT("Recording ended");
	}
	Writer.Reset();
}

void FStarRecorder::Fail(const FString& Message)
{
	LastMessage = FString::Printf(TEXT("Recording error: %s"), *Message);
	UE_LOG(LogStarRecorder, Warning, TEXT("%s"), *LastMessage);
}

void FStarRecorder::RegisterTicker()
{
	if (bTickerRegistered)
	{
		return;
	}
	TickerHandle = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(this, &FStarRecorder::TickRecorder));
	bTickerRegistered = true;
}

void FStarRecorder::UnregisterTicker()
{
	if (!bTickerRegistered)
	{
		return;
	}
	FTSTicker::GetCoreTicker().RemoveTicker(TickerHandle);
	TickerHandle.Reset();
	bTickerRegistered = false;
}
