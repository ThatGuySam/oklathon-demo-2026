#pragma once

#include "CoreMinimal.h"
#include "Containers/Ticker.h"
#include "Templates/SharedPointer.h"
#include "Templates/UniquePtr.h"

class FFrameGrabber;
class FSceneViewport;
class FStarRecorderWriter;
class UGameViewportClient;

// Records the game viewport to a silent H.264 MP4 under Saved/Movies.
// Frames are grabbed from the viewport back buffer with FFrameGrabber and piped
// to /opt/homebrew/bin/ffmpeg on a worker thread. Output runs at a fixed 30 fps:
// frames are placed by wall-clock time, so the file is as long as the recording.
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
	bool Recording() const;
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
	double StartSeconds = 0.0;
	double StopSeconds = 0.0;
	double DrainStartSeconds = 0.0;
	int32 PendingRequests = 0;
	int64 NextRequestIndex = 0;
	int64 TotalFrames = 0;
	int64 CapturedFrames = 0;
	int64 DroppedFrames = 0;
};
