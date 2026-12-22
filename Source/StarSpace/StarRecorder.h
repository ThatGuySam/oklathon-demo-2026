#pragma once

#include "CoreMinimal.h"
#include "Containers/Ticker.h"
#include "Templates/SharedPointer.h"
#include "Templates/UniquePtr.h"

class FFrameGrabber;
class FSceneViewport;
class FStarRecorderWriter;
class UGameViewportClient;

// Records the game viewport to a silent MP4 under Saved/Movies.
// Frames are grabbed from the viewport back buffer with FFrameGrabber and written
// with StarVideoWriter on a worker thread. Output runs at a fixed 30 fps:
// frames are placed by wall-clock time, so the file is as long as the recording.
// Start returns at once. The encoder needs a moment to start, and capture begins when it is
// ready. Stopping before that cancels the recording.
// Resizing the viewport ends the recording, because the grabber's capture rect is fixed.
// FrameGrabber.h lives in the engine's MovieSceneCapture module; Build.cs must list it.
class FStarRecorder
{
public:
	FStarRecorder();
	~FStarRecorder();

	FStarRecorder(const FStarRecorder&) = delete;
	FStarRecorder& operator=(const FStarRecorder&) = delete;

	void Start(UGameViewportClient* Viewport, const FString& Label);
	void Stop();
	/** True from Start to Stop, also while the encoder starts. */
	bool Recording() const;
	/** True until the file is saved or lost. */
	bool Busy() const;
	/** True when the last recording was lost. Status() says why. */
	bool Failed() const;
	FString Status() const;
	void Shutdown();

private:
	enum class EState : uint8
	{
		Idle,
		Recording,
		Draining,
		Finalizing
	};

	void BeginCapture(const TSharedRef<FSceneViewport>& SceneViewport);
	bool TickRecorder(float DeltaSeconds);
	void RequestFrame(double NowSeconds);
	void PumpFrames();
	void ReleaseGrabber();
	void CollectWriterResult();
	void Fail(const FString& Message);
	void RegisterTicker();
	void UnregisterTicker();

	EState State = EState::Idle;
	TUniquePtr<FFrameGrabber> Grabber;
	TUniquePtr<FStarRecorderWriter> Writer;
	FTSTicker::FDelegateHandle TickerHandle;
	bool bTickerRegistered = false;

	TWeakPtr<FSceneViewport> CapturedViewport;
	FIntPoint ViewportSize = FIntPoint::ZeroValue;
	FIntPoint FrameSize = FIntPoint::ZeroValue;
	FString OutputPath;
	FString LastMessage;
	bool bFailed = false;
	double StartSeconds = 0.0;
	double StopSeconds = 0.0;
	double DrainStartSeconds = 0.0;
	int32 PendingRequests = 0;
	int64 NextRequestIndex = 0;
	int64 TotalFrames = 0;
	int64 CapturedFrames = 0;
	int64 DroppedFrames = 0;
};
