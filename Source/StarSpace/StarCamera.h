// Native macOS camera capture (AVFoundation) with live preview and projector auto-calibration.
#pragma once

#include "CoreMinimal.h"
#include "Templates/UniquePtr.h"

class UCanvas;
class UTexture2D;
struct FStarCameraImpl;

class FStarCamera
{
public:
	FStarCamera();
	~FStarCamera();

	FStarCamera(const FStarCamera&) = delete;
	FStarCamera& operator=(const FStarCamera&) = delete;

	// Selects the next available capture device. Restarts capture on it when active.
	void NextDevice();
	// Starts or stops capture. Camera permission is requested only from here.
	void Toggle();
	// Game-thread update: uploads the newest frame and advances calibration.
	void Tick();
	UTexture2D* Preview() const;
	FString Status() const;
	bool Active() const;

	// Starts automatic calibration. CameraTarget holds the desired output corners in normalized
	// camera-preview coordinates (top-left origin), ordered TL, TR, BR, BL.
	void Calibrate(const TArray<FVector2D>& CameraTarget);
	// Draws the calibration pattern over the whole output. Call each frame while Calibrating().
	void DrawPattern(UCanvas* Canvas);
	bool Calibrating() const;
	// Returns true once per successful calibration with projector-normalized TL, TR, BR, BL corners.
	bool TakeResult(TArray<FVector2D>& OutProjectorCorners);
	void Cancel();
	void Shutdown();

private:
	TUniquePtr<FStarCameraImpl> Impl;
};
