#pragma once

#include "CoreMinimal.h"
#include "GameFramework/HUD.h"
#include "Templates/SharedPointer.h"
#include "StarHUD.generated.h"

class ACameraActor;
class APlayerController;
class FStarCamera;
class FStarMedia;
class FStarRecorder;
class UMaterialInterface;

enum class EStarView : uint8
{
	Preview,
	Projector,
	CameraSetup
};

enum class EStarCommand : uint8
{
	None,
	ShowPreview,
	ShowProjector,
	ShowCamera,
	PlayPause,
	OpenVideo,
	OpenLogo,
	ClearLogo,
	ResetDemo,
	ResetView,
	ToggleGrid,
	ToggleBlackout,
	SaveMapping,
	LoadMapping,
	ResetPoints,
	NextPoint,
	ToggleCamera,
	NextCamera,
	Calibrate,
	Record,
	Fullscreen,
	Shortcuts,
	HideControls,
	Cancel
};

enum class EStarControl : uint8
{
	Tab,
	Button,
	Slider,
	Section,
	Hint,
	Status
};

enum class EStarDrag : uint8
{
	None,
	Button,
	Panel,
	Slider,
	Point,
	Orbit
};

enum class EStarCalibration : uint8
{
	Idle,
	Settling,
	Running
};

/** One laid-out panel element, in canvas pixels. */
struct FStarControl
{
	EStarControl Kind = EStarControl::Button;
	EStarCommand Command = EStarCommand::None;
	int32 SliderIndex = INDEX_NONE;
	FBox2D Box = FBox2D(ForceInit);
	FString Label;
};

/**
 * The StarSpace application: scene setup, both views, camera setup, native canvas controls and input.
 * Points are normalized with a top-left origin, ordered TL TR BR BL.
 */
UCLASS()
class AStarHUD : public AHUD
{
	GENERATED_BODY()

public:
	AStarHUD();

	virtual void Tick(float DeltaSeconds) override;
	virtual void DrawHUD() override;

protected:
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type EndPlayReason) override;

private:
	// Scene
	void CreateScene();
	void LoadStartupMedia();
	void UpdateSceneCamera(float DeltaSeconds);

	// Input
	void ConfigureInput(APlayerController& Controller);
	void RestoreInputAfterDialog();
	void HandleKeys(APlayerController& Controller, float DeltaSeconds);
	void HandleArrows(APlayerController& Controller, float DeltaSeconds);
	void HandleMouse(APlayerController& Controller);
	void PressMouse();
	void DragMouse();
	void ReleaseMouse();
	void UpdateCursor(APlayerController& Controller) const;

	// Commands
	void Execute(EStarCommand Command);
	void SetStarView(EStarView NewView);
	void CancelCurrent();
	void ToggleFullscreen();
	bool IsFullscreen() const;
	void SmokeAction(FName ActionName);

	// Recording and calibration
	void ToggleRecording();
	void StartRecording();
	void TickRecording(float DeltaSeconds);
	void BeginCalibration();
	void TickCalibration();
	void FailCalibration(const FString& Reason);

	// Mapping
	bool SaveMapping() const;
	bool LoadMapping();
	void SetSlider(int32 Index, double Fraction);
	double SliderFraction(int32 Index) const;
	void ApplyLogo();
	bool MovePoint(int32 Index, const FVector2D& Position);
	TArray<FVector2D>& EditPoints();
	const TArray<FVector2D>& EditPoints() const;

	// Layout
	void BuildControls();
	FBox2D PointArea() const;
	FVector2D PointToScreen(int32 Index) const;
	FVector2D HandlePosition(int32 Index) const;
	const FStarControl* ControlAt(const FVector2D& Position) const;
	bool IsClean() const;
	bool ControlsVisible() const;
	bool IsCommandOn(EStarCommand Command) const;

	// Painting
	void PaintView();
	void PaintProjector();
	void PaintGrid();
	void PaintCamera();
	void PaintPoints();
	void PaintPanel();
	void PaintControl(const FStarControl& Control);
	void PaintToast();
	void PaintShortcuts();

	void Notify(const FString& Message, bool bError = false, bool bShowWhenHidden = false);
	double Now() const;

	UPROPERTY(Transient)
	TObjectPtr<AActor> BuildingActor;

	UPROPERTY(Transient)
	TObjectPtr<ACameraActor> SceneCamera;

	UPROPERTY(Transient)
	TObjectPtr<UMaterialInterface> ProjectionMaterial;

	UPROPERTY(Transient)
	TObjectPtr<UMaterialInterface> SurroundingsMaterial;

	TSharedPtr<FStarMedia> StarMedia;
	TSharedPtr<FStarCamera> StarCamera;
	TSharedPtr<FStarRecorder> StarRecorder;

	EStarView StarView = EStarView::Preview;
	bool bSmokeMode = false;
	bool bSmokeControls = false;
	FString SmokeVideo;
	bool bInputConfigured = false;
	bool bControlsHidden = false;
	bool bGrid = false;
	bool bBlackout = false;
	bool bShortcutsOpen = false;

	double OrbitYaw = 0.0;
	double OrbitYawTarget = 0.0;
	double OrbitDistance = 1.0;
	double OrbitDistanceTarget = 1.0;

	TArray<FVector2D> ProjectorCorners;
	TArray<FVector2D> CameraTargets;
	int32 SelectedPoint = 0;
	double ArrowHeldSeconds = 0.0;

	FVector2D LogoCenter = FVector2D(0.5, 0.5);
	double LogoWidth = 0.25;

	double RecordDelay = -1.0;
	bool bWasRecording = false;
	bool bWasRecorderBusy = false;

	EStarCalibration CalibrationPhase = EStarCalibration::Idle;
	double CalibrationPhaseStart = 0.0;
	FVector2D CalibrationSize = FVector2D::ZeroVector;
	bool bRestoreWindowed = false;

	TArray<FStarControl> Controls;
	FVector2D ScreenSize = FVector2D::ZeroVector;
	double LastResizeTime = 0.0;
	double UiScale = 1.0;
	double PanelScale = 1.0;
	FBox2D PanelBox = FBox2D(ForceInit);
	/** Panel position within the free space of each view, 0..1 per axis, so it survives resizing. */
	FVector2D PanelAnchors[3] = {FVector2D(0.0, 0.0), FVector2D(0.5, 0.5), FVector2D(0.0, 0.0)};

	FVector2D MousePosition = FVector2D(-1.0, -1.0);
	FVector2D LastMousePosition = FVector2D(-1.0, -1.0);
	FVector2D DragOffset = FVector2D::ZeroVector;
	EStarDrag DragKind = EStarDrag::None;
	EStarCommand PressedCommand = EStarCommand::None;
	int32 DragIndex = INDEX_NONE;

	FString ToastText;
	double ToastEnds = 0.0;
	bool bToastError = false;
	bool bToastWhenHidden = false;
};
