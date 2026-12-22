#include "StarRecorder.h"

#include "StarTools.h"
#include "StarVideo.h"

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
#include "Misc/Paths.h"
#include "Misc/ScopeLock.h"
#include "PixelFormat.h"
#include "RenderingThread.h"
#include "Slate/SceneViewport.h"
#include "Widgets/SViewport.h"

#include <atomic>
#include <string>

DEFINE_LOG_CATEGORY_STATIC(LogStarRecorder, Log, All);

namespace StarRecorderPrivate
{
	constexpr int32 FramesPerSecond = 30;
	constexpr int32 MaxQueuedFrames = 8;
	constexpr int32 GrabberSurfaces = 3;
	constexpr double DrainTimeoutSeconds = 1.5;
	constexpr double EncoderExitTimeoutSeconds = 60.0;
	constexpr double EncoderDiscardTimeoutSeconds = 2.0;
	constexpr double ShutdownTimeoutSeconds = 30.0;

	static_assert(sizeof(FColor) == 4, "FColor must be 4 bytes, like the frames StarVideoWriter takes");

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

// Starts the encoder and feeds it raw BGRA frames on its own thread.
class FStarRecorderWriter final : public FRunnable
{
public:
	FStarRecorderWriter(const FString& InFinalPath, FIntPoint InSize, int32 InFps)
		: FinalPath(InFinalPath)
		, PartPath(InFinalPath + TEXT(".part"))
		, Size(InSize)
		, Fps(InFps)
		, WakeEvent(FPlatformProcess::GetSynchEventFromPool(false))
	{
	}

	virtual ~FStarRecorderWriter() override
	{
		Abort();
		Join();
		FPlatformProcess::ReturnSynchEventToPool(WakeEvent);
	}

	bool Launch()
	{
		Thread = FRunnableThread::Create(this, TEXT("StarRecorderWriter"), 0, TPri_Normal);
		return Thread != nullptr;
	}

	// True once the encoder has proved that it works and takes frames.
	bool IsReady() const
	{
		return bReady;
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
		WakeEvent->Trigger();
	}

	// Ends at once without a file, also while the encoder is starting.
	void Abort()
	{
		bAbortRequested = true;
		Encoder.Abort();
		WakeEvent->Trigger();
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

	bool HasFailed() const
	{
		FScopeLock ResultLock(&Lock);
		return bFailed;
	}

	FString ResultMessage() const
	{
		FScopeLock ResultLock(&Lock);
		return Message;
	}

	virtual uint32 Run() override
	{
		if (!Encoder.Open(TCHAR_TO_UTF8(*PartPath), Size.X, Size.Y, Fps))
		{
			Discard(EncoderError());
			return 0;
		}
		if (IsBasicFormat())
		{
			UE_LOG(LogStarRecorder, Warning, TEXT("H.264 does not work here, so this recording is MPEG-4: %s"), *EncoderError());
		}
		bReady = true;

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

			if (bAbortRequested)
			{
				Discard(FString());
				return 0;
			}

			for (StarRecorderPrivate::FQueuedFrame& Frame : Batch)
			{
				if (!Consume(Frame))
				{
					Discard(EncoderError());
					return 0;
				}
			}

			if (bFinish)
			{
				Finalize(Total);
				return 0;
			}
		}
	}

private:
	bool IsBasicFormat() const
	{
		return Encoder.Format() != "H.264";
	}

	FString EncoderError() const
	{
		return UTF8_TO_TCHAR(Encoder.Error().c_str());
	}

	void Complete(bool bInFailed, const FString& InMessage)
	{
		if (bInFailed)
		{
			UE_LOG(LogStarRecorder, Warning, TEXT("%s"), *InMessage);
		}
		else
		{
			UE_LOG(LogStarRecorder, Log, TEXT("%s"), *InMessage);
		}
		FScopeLock ResultLock(&Lock);
		Message = InMessage;
		bFailed = bInFailed;
		bDone = true;
	}

	bool WriteFrame(const TArray<FColor>& Pixels)
	{
		if (!Encoder.Write(reinterpret_cast<const uint8*>(Pixels.GetData())))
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
				return false;
			}
		}
		if (!WriteFrame(Frame.Pixels))
		{
			return false;
		}
		LastPixels = MoveTemp(Frame.Pixels);
		return true;
	}

	// Ends without a file. The reason matters only if nobody asked for this.
	void Discard(const FString& Reason)
	{
		// The encoder must be gone first, or it could create the file again.
		Encoder.Close(StarRecorderPrivate::EncoderDiscardTimeoutSeconds);
		IFileManager::Get().Delete(*PartPath, false, true, true);
		if (bAbortRequested)
		{
			Complete(false, TEXT("Recording cancelled"));
			return;
		}
		const FString Known = Reason.IsEmpty() ? FString(TEXT("the encoder stopped")) : Reason;
		const FString Problem = UTF8_TO_TCHAR(StarToolsProblem().c_str());
		if (!Problem.IsEmpty())
		{
			UE_LOG(LogStarRecorder, Warning, TEXT("%s"), *Known);
		}
		Complete(true, TEXT("Recording failed: ") + (Problem.IsEmpty() ? Known : Problem));
	}

	void Finalize(int64 Total)
	{
		if (LastPixels.Num() == 0)
		{
			Discard(TEXT("no frames were captured"));
			return;
		}
		while (NextIndex < Total)
		{
			if (!WriteFrame(LastPixels))
			{
				Discard(EncoderError());
				return;
			}
		}
		if (!Encoder.Close(StarRecorderPrivate::EncoderExitTimeoutSeconds))
		{
			Discard(EncoderError());
			return;
		}
		if (!IFileManager::Get().Move(*FinalPath, *PartPath))
		{
			Complete(true, FString::Printf(TEXT("Recording could not be renamed. It is in %s"), *PartPath));
			return;
		}
		Complete(false, FString::Printf(TEXT("Saved %s%s (%s, %lld frames)"),
			*FPaths::GetCleanFilename(FinalPath),
			IsBasicFormat() ? TEXT(" in a basic format") : TEXT(""),
			*StarRecorderPrivate::FormatClock(static_cast<double>(NextIndex) / Fps),
			static_cast<long long>(NextIndex)));
	}

	const FString FinalPath;
	const FString PartPath;
	const FIntPoint Size;
	const int32 Fps;

	StarVideoWriter Encoder;
	FEvent* const WakeEvent;
	FRunnableThread* Thread = nullptr;
	std::atomic<bool> bReady { false };
	std::atomic<bool> bAbortRequested { false };

	mutable FCriticalSection Lock;
	TArray<StarRecorderPrivate::FQueuedFrame> Queue;
	bool bFinishRequested = false;
	int64 RequestedTotal = 0;
	bool bDone = false;
	bool bFailed = false;
	FString Message;

	// Worker-thread only.
	int64 NextIndex = 0;
	TArray<FColor> LastPixels;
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

	const FString Directory = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir() / TEXT("Movies"));
	if (!IFileManager::Get().MakeDirectory(*Directory, true))
	{
		Fail(FString::Printf(TEXT("cannot create %s"), *Directory));
		return;
	}
	const FString Stamp = FDateTime::Now().ToString(TEXT("%Y%m%d-%H%M%S-%s"));
	const FString Path = Directory / FString::Printf(TEXT("StarSpace_%s_%s.mp4"), *SanitizeLabel(Label), *Stamp);

	Writer = MakeUnique<FStarRecorderWriter>(Path, EvenSize, FramesPerSecond);
	if (!Writer->Launch())
	{
		Writer.Reset();
		Fail(TEXT("could not start the writer thread"));
		return;
	}

	CapturedViewport = SceneViewport;
	ViewportSize = ViewSize;
	FrameSize = EvenSize;
	OutputPath = Path;
	PendingRequests = 0;
	NextRequestIndex = 0;
	TotalFrames = 0;
	CapturedFrames = 0;
	DroppedFrames = 0;
	bFailed = false;
	State = EState::Recording;
	LastMessage.Reset();
	RegisterTicker();
}

// The encoder is ready. Nothing before this moment is part of the recording.
void FStarRecorder::BeginCapture(const TSharedRef<FSceneViewport>& SceneViewport)
{
	using namespace StarRecorderPrivate;

	Grabber = MakeUnique<FFrameGrabber>(SceneViewport, FrameSize, PF_B8G8R8A8, GrabberSurfaces);
	Grabber->StartCapturingFrames();
	StartSeconds = FPlatformTime::Seconds();
	UE_LOG(LogStarRecorder, Log, TEXT("Recording %dx%d @%d fps to %s"), FrameSize.X, FrameSize.Y, FramesPerSecond, *OutputPath);
	RequestFrame(StartSeconds);
}

void FStarRecorder::Stop()
{
	if (State != EState::Recording)
	{
		return;
	}
	if (!Grabber.IsValid())
	{
		// The encoder is still starting, so there is nothing to save.
		Writer->Abort();
		LastMessage = TEXT("Recording cancelled");
		State = EState::Finalizing;
		return;
	}
	StopSeconds = FPlatformTime::Seconds();
	PumpFrames();
	TotalFrames = FMath::Max<int64>(1, static_cast<int64>(FMath::FloorToDouble((StopSeconds - StartSeconds) * StarRecorderPrivate::FramesPerSecond)));
	if (Grabber->IsCapturingFrames())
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

bool FStarRecorder::Busy() const
{
	return State != EState::Idle;
}

bool FStarRecorder::Failed() const
{
	return bFailed;
}

FString FStarRecorder::Status() const
{
	switch (State)
	{
	case EState::Recording:
		if (!Grabber.IsValid())
		{
			return TEXT("Starting");
		}
		return FString::Printf(TEXT("REC %s  %dx%d @%d fps  %lld captured, %lld dropped"),
			*StarRecorderPrivate::FormatClock(FPlatformTime::Seconds() - StartSeconds),
			FrameSize.X, FrameSize.Y, StarRecorderPrivate::FramesPerSecond,
			static_cast<long long>(CapturedFrames), static_cast<long long>(DroppedFrames));
	case EState::Draining:
	case EState::Finalizing:
		if (!LastMessage.IsEmpty())
		{
			return LastMessage;
		}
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
				UE_LOG(LogStarRecorder, Warning, TEXT("The encoder did not finish in time, so %s is lost"), *OutputPath);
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
	{
		if (Writer->IsDone())
		{
			ReleaseGrabber();
			CollectWriterResult();
			State = EState::Idle;
			break;
		}
		const TSharedPtr<FSceneViewport> Current = CapturedViewport.Pin();
		if (!Current.IsValid() || Current->GetSizeXY() != ViewportSize)
		{
			UE_LOG(LogStarRecorder, Warning, TEXT("Viewport resized or closed; ending the recording"));
			Stop();
			break;
		}
		if (Grabber.IsValid())
		{
			PumpFrames();
			RequestFrame(NowSeconds);
		}
		else if (Writer->IsReady())
		{
			BeginCapture(Current.ToSharedRef());
		}
		break;
	}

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
	bFailed = Writer->HasFailed();
	Writer.Reset();
}

void FStarRecorder::Fail(const FString& Message)
{
	LastMessage = FString::Printf(TEXT("Recording error: %s"), *Message);
	bFailed = true;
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
