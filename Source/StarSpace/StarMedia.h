#pragma once

#include "CoreMinimal.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Templates/Function.h"
#include "Templates/SharedPointer.h"
#include "Templates/UniquePtr.h"
#include "UObject/StrongObjectPtr.h"
#include "UObject/WeakObjectPtrTemplates.h"

class FStarVideoStream;
class UCanvas;
class UWorld;

/**
 * Composes the projected picture: demo artwork or a looping local video, plus an optional logo.
 * Game thread only. The picture is 1920x1080, sRGB, with alpha always 1.
 */
class FStarMedia : public TSharedFromThis<FStarMedia>
{
public:
	FStarMedia();
	~FStarMedia();
	FStarMedia(const FStarMedia&) = delete;
	FStarMedia& operator=(const FStarMedia&) = delete;

	void Init(UWorld* World);
	void Tick(float DeltaSeconds);
	void Shutdown();

	/** Null before Init and after Shutdown. The same object is kept for the whole session. */
	UTextureRenderTarget2D* Texture() const;

	/**
	 * Shows the system's file picker and loads the choice. On Linux this returns while the picker is still open.
	 * Closed runs once, when it has closed. Does nothing while another picker is open.
	 */
	void OpenVideo(TUniqueFunction<void()> Closed);
	void OpenLogo(TUniqueFunction<void()> Closed);

	/**
	 * Starts decoding in the background. The current picture stays up until the first frame is ready.
	 * Returns false if decoding could not start. Later decode errors appear in Status().
	 */
	bool LoadVideo(const FString& Path);

	/** Loads synchronously. On failure the previous logo stays and Status() has the reason. */
	bool LoadLogo(const FString& Path);

	void ClearLogo();

	/** Center is normalized with a top-left origin. Width is a fraction of the picture width. */
	void SetLogo(FVector2D Center, float Width);

	void TogglePlay();

	/** Returns to the demo artwork and resumes playback. The logo is kept. */
	void ResetDemo();

	FString Status() const;

	/** Each error once, for a message on screen. The status line is too short for some. Empty when there is none. */
	FString TakeError();

private:
	void AdvanceVideo(double Seconds);
	void Render();
	void DrawArtwork(UCanvas* Canvas) const;
	void DrawGlints(UCanvas* Canvas) const;
	void DrawOcean(UCanvas* Canvas) const;
	void DrawLogo(UCanvas* Canvas) const;
	void SetError(const FString& Reason);
	void PickFile(const FString& Title, const TArray<FString>& Extensions, const TCHAR* StartOption,
		bool (FStarMedia::*Load)(const FString& Path), TUniqueFunction<void()> Closed);

	TWeakObjectPtr<UWorld> WorldRef;
	TStrongObjectPtr<UTextureRenderTarget2D> Target;
	TStrongObjectPtr<UTexture2D> Artwork;
	TStrongObjectPtr<UTexture2D> Glow;
	TStrongObjectPtr<UTexture2D> VideoTexture;
	TStrongObjectPtr<UTexture2D> Logo;

	TUniquePtr<FStarVideoStream> CurrentVideo;
	TUniquePtr<FStarVideoStream> PendingVideo;

	FVector2D LogoCenter = FVector2D(0.5, 0.82);
	double LogoWidth = 0.22;
	double DemoTime = 0.0;
	bool bPlaying = true;
	bool bPickerOpen = false;
	FString LastError;
	FString NewError;
	FString LastDirectory;
};
