#include "StarHUD.h"

#include "StarBuilding.h"
#include "StarCamera.h"
#include "StarMaterials.h"
#include "StarMedia.h"
#include "StarRecorder.h"
#include "StarSmoke.h"

#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "CanvasItem.h"
#include "CanvasTypes.h"
#include "Components/SceneComponent.h"
#include "Engine/Canvas.h"
#include "Engine/Engine.h"
#include "Engine/Font.h"
#include "Engine/GameViewportClient.h"
#include "Engine/Scene.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Engine/World.h"
#include "Fonts/FontMeasure.h"
#include "Fonts/SlateFontInfo.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/PlayerController.h"
#include "GenericPlatform/ICursor.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformTime.h"
#include "InputCoreTypes.h"
#include "Materials/MaterialInterface.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "RenderUtils.h"
#include "Rendering/SlateRenderer.h"
#include "TextureResource.h"
#include "UnrealClient.h"

DEFINE_LOG_CATEGORY_STATIC(LogStarHUD, Log, All);

namespace StarHudPrivate
{
	// Panel metrics, in units of one pixel at 1600x900.
	constexpr double PanelWidth = 304.0;
	constexpr double PanelPadding = 16.0;
	constexpr double HeaderHeight = 48.0;
	constexpr double ScreenMargin = 20.0;
	constexpr double HandleRadius = 9.0;
	constexpr double HandleReach = 24.0;

	constexpr double SceneFieldOfView = 64.0;
	constexpr double RecordNoticeSeconds = 1.8;
	/** The interface disappears this long before capture starts, so no frame with controls can be recorded. */
	constexpr double RecordClearSeconds = 0.25;
	/** macOS animates into fullscreen. Calibration waits for the window to stop changing size. */
	constexpr double CalibrationSettleSeconds = 1.5;
	constexpr double CalibrationStableSeconds = 1.0;
	constexpr double MinLogoWidth = 0.03;

	const TCHAR* const PointNames[4] = {TEXT("Top left"), TEXT("Top right"), TEXT("Bottom right"), TEXT("Bottom left")};
	const TCHAR* const SliderNames[3] = {TEXT("Logo X"), TEXT("Logo Y"), TEXT("Logo size")};

	FLinearColor Srgb(uint8 R, uint8 G, uint8 B, float Alpha = 1.0f)
	{
		FLinearColor Color = FLinearColor::FromSRGBColor(FColor(R, G, B));
		Color.A = Alpha;
		return Color;
	}

	FLinearColor Ink(float Alpha = 1.0f) { return Srgb(12, 14, 20, Alpha); }
	FLinearColor Paper(float Alpha = 1.0f) { return Srgb(244, 241, 233, Alpha); }
	FLinearColor Muted(float Alpha = 1.0f) { return Srgb(164, 169, 181, Alpha); }
	FLinearColor Gold(float Alpha = 1.0f) { return Srgb(244, 188, 82, Alpha); }
	FLinearColor Red(float Alpha = 1.0f) { return Srgb(240, 92, 88, Alpha); }

	/** Every keyboard command. Drives key handling, button labels and the shortcut sheet. */
	struct FCommandInfo
	{
		EStarCommand Command;
		FKey Key;
		const TCHAR* KeyLabel;
		const TCHAR* Label;
		bool bWhileRecording;
	};

	const TArray<FCommandInfo>& AllCommands()
	{
		static const TArray<FCommandInfo> Commands = {
			{EStarCommand::ShowPreview, EKeys::One, TEXT("1"), TEXT("Preview"), true},
			{EStarCommand::ShowProjector, EKeys::Two, TEXT("2"), TEXT("Projector"), true},
			{EStarCommand::ShowCamera, EKeys::Three, TEXT("3"), TEXT("Camera"), false},
			{EStarCommand::PlayPause, EKeys::SpaceBar, TEXT("Space"), TEXT("Play/pause"), true},
			{EStarCommand::OpenVideo, EKeys::V, TEXT("V"), TEXT("Open video"), false},
			{EStarCommand::OpenLogo, EKeys::L, TEXT("L"), TEXT("Open logo"), false},
			{EStarCommand::ClearLogo, EKeys::X, TEXT("X"), TEXT("Clear logo"), true},
			{EStarCommand::ResetDemo, EKeys::D, TEXT("D"), TEXT("Reset demo"), false},
			{EStarCommand::ResetView, EKeys::Zero, TEXT("0"), TEXT("Reset view"), true},
			{EStarCommand::ToggleGrid, EKeys::G, TEXT("G"), TEXT("Test grid"), true},
			{EStarCommand::ToggleBlackout, EKeys::B, TEXT("B"), TEXT("Blackout"), true},
			{EStarCommand::SaveMapping, EKeys::S, TEXT("S"), TEXT("Save corners"), false},
			{EStarCommand::LoadMapping, EKeys::O, TEXT("O"), TEXT("Load corners"), false},
			{EStarCommand::ResetPoints, EKeys::M, TEXT("M"), TEXT("Reset points"), false},
			{EStarCommand::NextPoint, EKeys::T, TEXT("T"), TEXT("Next point"), false},
			{EStarCommand::ToggleCamera, EKeys::C, TEXT("C"), TEXT("Camera on / off"), false},
			{EStarCommand::NextCamera, EKeys::N, TEXT("N"), TEXT("Next camera"), false},
			{EStarCommand::Calibrate, EKeys::Enter, TEXT("Enter"), TEXT("Run calibration"), false},
			{EStarCommand::Record, EKeys::R, TEXT("R"), TEXT("Record"), true},
			{EStarCommand::Fullscreen, EKeys::F, TEXT("F"), TEXT("Fullscreen"), false},
			{EStarCommand::Shortcuts, EKeys::K, TEXT("K"), TEXT("Shortcuts"), false},
			{EStarCommand::HideControls, EKeys::H, TEXT("H"), TEXT("Hide controls"), false},
			{EStarCommand::Cancel, EKeys::Escape, TEXT("Esc"), TEXT("Cancel or stop"), true},
		};
		return Commands;
	}

	const FCommandInfo* FindCommand(EStarCommand Command)
	{
		return AllCommands().FindByPredicate([Command](const FCommandInfo& Info) { return Info.Command == Command; });
	}

	TArray<FVector2D> FullFrame()
	{
		return {FVector2D(0.0, 0.0), FVector2D(1.0, 0.0), FVector2D(1.0, 1.0), FVector2D(0.0, 1.0)};
	}

	TArray<FVector2D> DefaultTargets()
	{
		return {FVector2D(0.25, 0.25), FVector2D(0.75, 0.25), FVector2D(0.75, 0.75), FVector2D(0.25, 0.75)};
	}

	/** Four finite points, clockwise from the top left on screen, forming a convex quad. */
	bool IsUsableQuad(const TArray<FVector2D>& Quad)
	{
		if (Quad.Num() != 4)
		{
			return false;
		}
		for (const FVector2D& Point : Quad)
		{
			if (!FMath::IsFinite(Point.X) || !FMath::IsFinite(Point.Y) || FMath::Abs(Point.X) > 4.0 || FMath::Abs(Point.Y) > 4.0)
			{
				return false;
			}
		}
		for (int32 Index = 0; Index < 4; ++Index)
		{
			const FVector2D Incoming = Quad[(Index + 1) % 4] - Quad[Index];
			const FVector2D Outgoing = Quad[(Index + 2) % 4] - Quad[(Index + 1) % 4];
			if (Incoming.X * Outgoing.Y - Incoming.Y * Outgoing.X < 1.0e-4)
			{
				return false;
			}
		}
		return true;
	}

	/** Projective map from the unit square to a convex quad. */
	struct FHomography
	{
		double A = 1.0, B = 0.0, C = 0.0;
		double D = 0.0, E = 1.0, F = 0.0;
		double G = 0.0, H = 0.0;

		explicit FHomography(const TArray<FVector2D>& Quad)
		{
			const FVector2D& P0 = Quad[0];
			const FVector2D& P1 = Quad[1];
			const FVector2D& P2 = Quad[2];
			const FVector2D& P3 = Quad[3];
			const FVector2D Sum = P0 - P1 + P2 - P3;
			const FVector2D Right = P1 - P2;
			const FVector2D Down = P3 - P2;
			const double Determinant = Right.X * Down.Y - Down.X * Right.Y;
			G = (Sum.X * Down.Y - Down.X * Sum.Y) / Determinant;
			H = (Right.X * Sum.Y - Sum.X * Right.Y) / Determinant;
			A = P1.X - P0.X + G * P1.X;
			B = P3.X - P0.X + H * P3.X;
			C = P0.X;
			D = P1.Y - P0.Y + G * P1.Y;
			E = P3.Y - P0.Y + H * P3.Y;
			F = P0.Y;
		}

		FVector2D Map(double U, double V) const
		{
			const double W = G * U + H * V + 1.0;
			return FVector2D((A * U + B * V + C) / W, (D * U + E * V + F) / W);
		}
	};

	enum class EAlign : uint8
	{
		Left,
		Center,
		Right
	};

	FSlateFontInfo MakeFont(double Pixels, bool bBold = false)
	{
		// Slate sizes are points at 96 dpi. Half-point steps keep the glyph atlas small while resizing.
		const double Points = FMath::Max(5.0, FMath::RoundToDouble(Pixels * 0.75 * 2.0) * 0.5);
		// Canvas silently draws nothing without a UFont, so FCoreStyle fonts do not work here.
		return FSlateFontInfo(UEngine::GetMediumFont(), static_cast<float>(Points), bBold ? FName(TEXT("Bold")) : FName(TEXT("Regular")));
	}

	FVector2D MeasureText(const FString& Text, const FSlateFontInfo& Font)
	{
		if (!FSlateApplication::IsInitialized() || !FSlateApplication::Get().GetRenderer())
		{
			return FVector2D::ZeroVector;
		}
		return FVector2D(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(Text, Font));
	}

	/** Shortens text with an ellipsis until it fits. */
	FString FitText(const FString& Source, const FSlateFontInfo& Font, double MaxWidth)
	{
		const FString Text = Source.Replace(TEXT("\r"), TEXT("")).Replace(TEXT("\n"), TEXT(" "));
		if (MeasureText(Text, Font).X <= MaxWidth)
		{
			return Text;
		}
		int32 Low = 0;
		int32 High = Text.Len();
		while (Low < High)
		{
			const int32 Middle = (Low + High + 1) / 2;
			if (MeasureText(Text.Left(Middle) + TEXT("…"), Font).X <= MaxWidth)
			{
				Low = Middle;
			}
			else
			{
				High = Middle - 1;
			}
		}
		return Text.Left(Low).TrimEnd() + TEXT("…");
	}

	/** Canvas primitives. Everything is triangles or tiles, so nothing depends on content assets. */
	struct FPainter
	{
		UCanvas& Target;

		void Fill(const FBox2D& Box, const FLinearColor& Color) const
		{
			const FVector2D Min(FMath::RoundToDouble(Box.Min.X), FMath::RoundToDouble(Box.Min.Y));
			const FVector2D Max(FMath::RoundToDouble(Box.Max.X), FMath::RoundToDouble(Box.Max.Y));
			FCanvasTileItem Item(Min, Max - Min, Color);
			Item.BlendMode = Color.A >= 1.0f ? SE_BLEND_Opaque : SE_BLEND_Translucent;
			Target.DrawItem(Item);
		}

		void Frame(const FBox2D& Box, const FLinearColor& Color, double Width) const
		{
			const double W = FMath::Max(1.0, FMath::RoundToDouble(Width));
			Fill(FBox2D(Box.Min, FVector2D(Box.Max.X, Box.Min.Y + W)), Color);
			Fill(FBox2D(FVector2D(Box.Min.X, Box.Max.Y - W), Box.Max), Color);
			Fill(FBox2D(FVector2D(Box.Min.X, Box.Min.Y + W), FVector2D(Box.Min.X + W, Box.Max.Y - W)), Color);
			Fill(FBox2D(FVector2D(Box.Max.X - W, Box.Min.Y + W), FVector2D(Box.Max.X, Box.Max.Y - W)), Color);
		}

		void Triangles(const TArray<FCanvasUVTri>& List) const
		{
			FCanvasTriangleItem Item(List, GWhiteTexture);
			Item.BlendMode = SE_BLEND_Translucent;
			Target.DrawItem(Item);
		}

		static FCanvasUVTri Triangle(const FVector2D& P0, const FVector2D& P1, const FVector2D& P2, const FLinearColor& Color)
		{
			FCanvasUVTri Result;
			Result.V0_Pos = P0;
			Result.V1_Pos = P1;
			Result.V2_Pos = P2;
			Result.V0_UV = Result.V1_UV = Result.V2_UV = FVector2D::ZeroVector;
			Result.V0_Color = Result.V1_Color = Result.V2_Color = Color;
			return Result;
		}

		void Polyline(const TArray<FVector2D>& Points, const FLinearColor& Color, double Width) const
		{
			TArray<FCanvasUVTri> List;
			List.Reserve(Points.Num() * 2);
			for (int32 Index = 0; Index + 1 < Points.Num(); ++Index)
			{
				const FVector2D Along = (Points[Index + 1] - Points[Index]).GetSafeNormal();
				const FVector2D Side = FVector2D(-Along.Y, Along.X) * Width * 0.5;
				List.Add(Triangle(Points[Index] - Side, Points[Index] + Side, Points[Index + 1] + Side, Color));
				List.Add(Triangle(Points[Index] - Side, Points[Index + 1] + Side, Points[Index + 1] - Side, Color));
			}
			if (List.Num() > 0)
			{
				Triangles(List);
			}
		}

		void Line(const FVector2D& Start, const FVector2D& End, const FLinearColor& Color, double Width) const
		{
			Polyline({Start, End}, Color, Width);
		}

		void Disc(const FVector2D& Center, double Radius, const FLinearColor& Color) const
		{
			constexpr int32 Segments = 32;
			TArray<FCanvasUVTri> List;
			List.Reserve(Segments);
			for (int32 Index = 0; Index < Segments; ++Index)
			{
				const double Start = UE_DOUBLE_TWO_PI * Index / Segments;
				const double End = UE_DOUBLE_TWO_PI * (Index + 1) / Segments;
				List.Add(Triangle(
					Center,
					Center + FVector2D(FMath::Cos(Start), FMath::Sin(Start)) * Radius,
					Center + FVector2D(FMath::Cos(End), FMath::Sin(End)) * Radius,
					Color));
			}
			Triangles(List);
		}

		void Text(const FString& String, const FBox2D& Box, const FSlateFontInfo& Font, const FLinearColor& Color, EAlign Align = EAlign::Left) const
		{
			const double Available = Box.Max.X - Box.Min.X;
			if (String.IsEmpty() || Available <= 0.0)
			{
				return;
			}
			const FString Fitted = FitText(String, Font, Available);
			const FVector2D Size = MeasureText(Fitted, Font);
			double X = Box.Min.X;
			if (Align == EAlign::Center)
			{
				X += (Available - Size.X) * 0.5;
			}
			else if (Align == EAlign::Right)
			{
				X += Available - Size.X;
			}
			const double Y = (Box.Min.Y + Box.Max.Y - Size.Y) * 0.5;
			FCanvasTextItem Item(FVector2D(FMath::RoundToDouble(X), FMath::RoundToDouble(Y)), FText::FromString(Fitted), Font, Color);
			Item.BlendMode = SE_BLEND_Translucent;
			Target.DrawItem(Item);
		}

		void Texture(const UTexture& Source, const FBox2D& Box) const
		{
			if (const FTextureResource* Resource = Source.GetResource())
			{
				FCanvasTileItem Item(Box.Min, Resource, Box.GetSize(), FLinearColor::White);
				Item.BlendMode = SE_BLEND_Opaque;
				Target.DrawItem(Item);
			}
		}

		/** Perspective-correct textured quad. Canvas interpolates affinely, so the quad is finely tessellated. */
		void WarpedTexture(const UTexture& Source, const FHomography& Map, float Brightness) const
		{
			const FTextureResource* Resource = Source.GetResource();
			if (!Resource)
			{
				return;
			}
			constexpr int32 Columns = 64;
			constexpr int32 Rows = 36;
			TArray<FVector2D> Points;
			Points.Reserve((Columns + 1) * (Rows + 1));
			for (int32 Row = 0; Row <= Rows; ++Row)
			{
				for (int32 Column = 0; Column <= Columns; ++Column)
				{
					Points.Add(Map.Map(static_cast<double>(Column) / Columns, static_cast<double>(Row) / Rows));
				}
			}

			const FLinearColor Color(Brightness, Brightness, Brightness, 1.0f);
			TArray<FCanvasUVTri> List;
			List.Reserve(Columns * Rows * 2);
			for (int32 Row = 0; Row < Rows; ++Row)
			{
				for (int32 Column = 0; Column < Columns; ++Column)
				{
					const int32 First = Row * (Columns + 1) + Column;
					const FVector2D& TopLeft = Points[First];
					const FVector2D& TopRight = Points[First + 1];
					const FVector2D& BottomLeft = Points[First + Columns + 1];
					const FVector2D& BottomRight = Points[First + Columns + 2];
					const double U0 = static_cast<double>(Column) / Columns;
					const double U1 = static_cast<double>(Column + 1) / Columns;
					const double V0 = static_cast<double>(Row) / Rows;
					const double V1 = static_cast<double>(Row + 1) / Rows;

					FCanvasUVTri Upper = Triangle(TopLeft, TopRight, BottomRight, Color);
					Upper.V0_UV = FVector2D(U0, V0);
					Upper.V1_UV = FVector2D(U1, V0);
					Upper.V2_UV = FVector2D(U1, V1);
					List.Add(Upper);

					FCanvasUVTri Lower = Triangle(TopLeft, BottomRight, BottomLeft, Color);
					Lower.V0_UV = FVector2D(U0, V0);
					Lower.V1_UV = FVector2D(U1, V1);
					Lower.V2_UV = FVector2D(U0, V1);
					List.Add(Lower);
				}
			}
			FCanvasTriangleItem Item(List, Resource);
			Item.BlendMode = SE_BLEND_Opaque;
			Target.DrawItem(Item);
		}
	};

	FString MappingPath()
	{
		// The smoke test must never overwrite a real alignment.
		const bool bSmoke = FParse::Param(FCommandLine::Get(), TEXT("StarSmoke"));
		return FPaths::Combine(FPaths::ProjectSavedDir(), bSmoke ? TEXT("StarSmoke") : TEXT("StarSpace"), TEXT("ProjectorCorners.txt"));
	}
}

using namespace StarHudPrivate;

AStarHUD::AStarHUD()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.bStartWithTickEnabled = true;
	ProjectorCorners = FullFrame();
	CameraTargets = DefaultTargets();
}

void AStarHUD::BeginPlay()
{
	Super::BeginPlay();

	bSmokeMode = FParse::Param(FCommandLine::Get(), TEXT("StarSmoke"));
	StarMedia = MakeShared<FStarMedia>();
	StarCamera = MakeShared<FStarCamera>();
	StarRecorder = MakeShared<FStarRecorder>();

	StarMedia->Init(GetWorld());
	ApplyLogo();
	CreateScene();
	LoadStartupMedia();

	if (!bSmokeMode && IFileManager::Get().FileExists(*MappingPath()))
	{
		if (LoadMapping())
		{
			Notify(TEXT("Saved projector corners loaded"));
		}
		else
		{
			Notify(TEXT("Saved corners could not be read. Using the full frame."), true);
		}
	}
	UE_LOG(LogStarHUD, Display, TEXT("StarSpace ready. Smoke mode: %s"), bSmokeMode ? TEXT("on") : TEXT("off"));
}

void AStarHUD::EndPlay(const EEndPlayReason::Type EndPlayReason)
{
	if (StarRecorder.IsValid())
	{
		StarRecorder->Shutdown();
		StarRecorder.Reset();
	}
	if (StarCamera.IsValid())
	{
		StarCamera->Shutdown();
		StarCamera.Reset();
	}
	if (StarMedia.IsValid())
	{
		StarMedia->Shutdown();
		StarMedia.Reset();
	}
	Super::EndPlay(EndPlayReason);
}

void AStarHUD::CreateScene()
{
	UWorld* World = GetWorld();
	FActorSpawnParameters Parameters;
	Parameters.ObjectFlags |= RF_Transient;
	Parameters.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;

	UTextureRenderTarget2D* MediaTexture = StarMedia->Texture();
	if (!MediaTexture)
	{
		UE_LOG(LogStarHUD, Error, TEXT("Media has no texture after Init: %s"), *StarMedia->Status());
		Notify(TEXT("Media output is unavailable. ") + StarMedia->Status(), true);
	}
	ProjectionMaterial = StarMaterials::Create(this, MediaTexture);
	SurroundingsMaterial = StarMaterials::Create(this, nullptr);

	BuildingActor = World->SpawnActor<AActor>(AActor::StaticClass(), FTransform::Identity, Parameters);
	if (BuildingActor)
	{
		USceneComponent* BuildingRoot = NewObject<USceneComponent>(BuildingActor, TEXT("BuildingRoot"));
		BuildingRoot->SetMobility(EComponentMobility::Movable);
		BuildingActor->SetRootComponent(BuildingRoot);
		BuildingActor->AddInstanceComponent(BuildingRoot);
		BuildingRoot->RegisterComponent();
		StarBuilding::Build(BuildingActor, ProjectionMaterial, SurroundingsMaterial);
	}
	else
	{
		UE_LOG(LogStarHUD, Error, TEXT("Could not spawn the building actor"));
		Notify(TEXT("The 3D preview could not be created"), true);
	}

	SceneCamera = World->SpawnActor<ACameraActor>(ACameraActor::StaticClass(), FTransform::Identity, Parameters);
	if (!SceneCamera)
	{
		UE_LOG(LogStarHUD, Error, TEXT("Could not spawn the scene camera"));
		return;
	}

	UCameraComponent* Lens = SceneCamera->GetCameraComponent();
	Lens->SetFieldOfView(static_cast<float>(SceneFieldOfView));
	Lens->SetConstraintAspectRatio(false);
	Lens->PostProcessBlendWeight = 1.0f;

	// Unlit media should reach the screen unchanged: fixed exposure, no tone curve, no lens effects.
	FPostProcessSettings& Post = Lens->PostProcessSettings;
	Post.bOverride_AutoExposureMethod = true;
	Post.AutoExposureMethod = EAutoExposureMethod::AEM_Manual;
	Post.bOverride_AutoExposureApplyPhysicalCameraExposure = true;
	Post.AutoExposureApplyPhysicalCameraExposure = false;
	Post.bOverride_AutoExposureBias = true;
	Post.AutoExposureBias = 0.0f;
	Post.bOverride_ToneCurveAmount = true;
	Post.ToneCurveAmount = 0.0f;
	Post.bOverride_ExpandGamut = true;
	Post.ExpandGamut = 0.0f;
	Post.bOverride_BlueCorrection = true;
	Post.BlueCorrection = 0.0f;
	Post.bOverride_BloomIntensity = true;
	Post.BloomIntensity = 0.0f;
	Post.bOverride_VignetteIntensity = true;
	Post.VignetteIntensity = 0.0f;
	Post.bOverride_LensFlareIntensity = true;
	Post.LensFlareIntensity = 0.0f;
	Post.bOverride_SceneFringeIntensity = true;
	Post.SceneFringeIntensity = 0.0f;
	Post.bOverride_FilmGrainIntensity = true;
	Post.FilmGrainIntensity = 0.0f;
	Post.bOverride_MotionBlurAmount = true;
	Post.MotionBlurAmount = 0.0f;

	UpdateSceneCamera(0.0f);
}

void AStarHUD::LoadStartupMedia()
{
	// false: a comma or parenthesis is legal in a path and must not end the value.
	FString VideoPath;
	if (FParse::Value(FCommandLine::Get(), TEXT("-StarVideo="), VideoPath, false))
	{
		const bool bLoaded = StarMedia->LoadVideo(VideoPath);
		UE_LOG(LogStarHUD, Display, TEXT("Startup video %s: %s"), *VideoPath, bLoaded ? TEXT("accepted") : TEXT("rejected"));
	}
	FString LogoPath;
	if (FParse::Value(FCommandLine::Get(), TEXT("-StarLogo="), LogoPath, false))
	{
		const bool bLoaded = StarMedia->LoadLogo(LogoPath);
		UE_LOG(LogStarHUD, Display, TEXT("Startup logo %s: %s"), *LogoPath, bLoaded ? TEXT("accepted") : TEXT("rejected"));
	}
}

void AStarHUD::UpdateSceneCamera(float DeltaSeconds)
{
	if (bSmokeMode || DeltaSeconds <= 0.0f)
	{
		OrbitYaw = OrbitYawTarget;
		OrbitDistance = OrbitDistanceTarget;
	}
	else
	{
		OrbitYaw = FMath::FInterpTo(OrbitYaw, OrbitYawTarget, static_cast<double>(DeltaSeconds), 12.0);
		OrbitDistance = FMath::FInterpTo(OrbitDistance, OrbitDistanceTarget, static_cast<double>(DeltaSeconds), 12.0);
	}
	if (SceneCamera)
	{
		FVector ViewLocation = FVector::ZeroVector;
		FRotator ViewRotation = FRotator::ZeroRotator;
		StarBuilding::View(static_cast<float>(FRotator::NormalizeAxis(OrbitYaw)), static_cast<float>(OrbitDistance), ViewLocation, ViewRotation);
		SceneCamera->SetActorLocationAndRotation(ViewLocation, ViewRotation);
	}
}

void AStarHUD::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	APlayerController* Controller = GetOwningPlayerController();
	if (!Controller || !StarMedia.IsValid())
	{
		return;
	}
	if (!bInputConfigured)
	{
		ConfigureInput(*Controller);
	}
	if (SceneCamera && Controller->GetViewTarget() != SceneCamera.Get())
	{
		Controller->SetViewTarget(SceneCamera);
	}

	StarMedia->Tick(DeltaSeconds);
	if (const FString Problem = StarMedia->TakeError(); !Problem.IsEmpty())
	{
		Notify(Problem, true);
	}
	StarCamera->Tick();
	TickCalibration();

	if (!bSmokeMode && ScreenSize.X > 0.0)
	{
		BuildControls();
		HandleKeys(*Controller, DeltaSeconds);
		BuildControls();
		HandleMouse(*Controller);
	}
	TickRecording(DeltaSeconds);
	UpdateSceneCamera(DeltaSeconds);
	UpdateCursor(*Controller);
}

// Input

void AStarHUD::ConfigureInput(APlayerController& Controller)
{
	bInputConfigured = true;
	Controller.bAutoManageActiveCameraTarget = false;
	Controller.SetIgnoreMoveInput(true);
	Controller.SetIgnoreLookInput(true);
	Controller.bShowMouseCursor = true;

	FInputModeGameAndUI Mode;
	Mode.SetHideCursorDuringCapture(false);
	Mode.SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock);
	Controller.SetInputMode(Mode);
	if (FSlateApplication::IsInitialized())
	{
		FSlateApplication::Get().SetAllUserFocusToGameViewport();
	}
	// Engine warnings must never appear on the building or in a recording.
	Controller.ConsoleCommand(TEXT("DisableAllScreenMessages"));
}

void AStarHUD::RestoreInputAfterDialog()
{
	// A modal dialog swallows key and button releases.
	DragKind = EStarDrag::None;
	PressedCommand = EStarCommand::None;
	if (APlayerController* Controller = GetOwningPlayerController())
	{
		Controller->FlushPressedKeys();
	}
	if (FSlateApplication::IsInitialized())
	{
		FSlateApplication::Get().SetAllUserFocusToGameViewport();
	}
}

void AStarHUD::HandleKeys(APlayerController& Controller, float DeltaSeconds)
{
	const FKey SystemModifiers[] = {EKeys::LeftCommand, EKeys::RightCommand, EKeys::LeftControl, EKeys::RightControl, EKeys::LeftAlt, EKeys::RightAlt};
	for (const FKey& Modifier : SystemModifiers)
	{
		if (Controller.IsInputKeyDown(Modifier))
		{
			return;
		}
	}
	for (const FCommandInfo& Info : AllCommands())
	{
		if (Controller.WasInputKeyJustPressed(Info.Key))
		{
			Execute(Info.Command);
			// One command per frame: a dialog may have flushed the input this loop is reading.
			return;
		}
	}
	HandleArrows(Controller, DeltaSeconds);
}

void AStarHUD::HandleArrows(APlayerController& Controller, float DeltaSeconds)
{
	FVector2D Held = FVector2D::ZeroVector;
	FVector2D Pressed = FVector2D::ZeroVector;
	const TPair<FKey, FVector2D> Arrows[] = {
		{EKeys::Left, FVector2D(-1.0, 0.0)},
		{EKeys::Right, FVector2D(1.0, 0.0)},
		{EKeys::Up, FVector2D(0.0, -1.0)},
		{EKeys::Down, FVector2D(0.0, 1.0)}};
	for (const TPair<FKey, FVector2D>& Arrow : Arrows)
	{
		if (Controller.IsInputKeyDown(Arrow.Key))
		{
			Held += Arrow.Value;
		}
		if (Controller.WasInputKeyJustPressed(Arrow.Key))
		{
			Pressed += Arrow.Value;
		}
	}
	ArrowHeldSeconds = Held.IsZero() ? 0.0 : ArrowHeldSeconds + DeltaSeconds;
	if (CalibrationPhase != EStarCalibration::Idle || bBlackout)
	{
		return;
	}

	if (StarView == EStarView::Preview)
	{
		OrbitYawTarget += Held.X * 50.0 * DeltaSeconds;
		OrbitDistanceTarget = FMath::Clamp(OrbitDistanceTarget * FMath::Pow(2.0, Held.Y * DeltaSeconds), 0.45, 2.5);
		return;
	}
	if (!ControlsVisible())
	{
		return;
	}
	FVector2D Pixels = Pressed;
	if (ArrowHeldSeconds > 0.35)
	{
		Pixels += Held * 60.0 * DeltaSeconds;
	}
	if (Pixels.IsZero())
	{
		return;
	}
	if (Controller.IsInputKeyDown(EKeys::LeftShift) || Controller.IsInputKeyDown(EKeys::RightShift))
	{
		Pixels *= 10.0;
	}
	const FVector2D Area = PointArea().GetSize();
	if (Area.X > 1.0 && Area.Y > 1.0)
	{
		MovePoint(SelectedPoint, EditPoints()[SelectedPoint] + FVector2D(Pixels.X / Area.X, Pixels.Y / Area.Y));
	}
}

void AStarHUD::HandleMouse(APlayerController& Controller)
{
	LastMousePosition = MousePosition;
	int32 ViewportX = 0;
	int32 ViewportY = 0;
	float CursorX = 0.0f;
	float CursorY = 0.0f;
	Controller.GetViewportSize(ViewportX, ViewportY);
	if (ViewportX > 0 && ViewportY > 0 && Controller.GetMousePosition(CursorX, CursorY))
	{
		MousePosition = FVector2D(CursorX * ScreenSize.X / ViewportX, CursorY * ScreenSize.Y / ViewportY);
	}
	else if (DragKind == EStarDrag::None)
	{
		MousePosition = FVector2D(-1.0, -1.0);
	}

	if (Controller.WasInputKeyJustPressed(EKeys::LeftMouseButton))
	{
		PressMouse();
	}
	else if (DragKind != EStarDrag::None && Controller.IsInputKeyDown(EKeys::LeftMouseButton))
	{
		DragMouse();
	}
	if (DragKind != EStarDrag::None && !Controller.IsInputKeyDown(EKeys::LeftMouseButton))
	{
		ReleaseMouse();
	}

	const double Wheel = (Controller.WasInputKeyJustPressed(EKeys::MouseScrollUp) ? 1.0 : 0.0)
		- (Controller.WasInputKeyJustPressed(EKeys::MouseScrollDown) ? 1.0 : 0.0);
	if (Wheel == 0.0 || bShortcutsOpen || bBlackout || CalibrationPhase != EStarCalibration::Idle)
	{
		return;
	}
	const FStarControl* Hovered = ControlsVisible() ? ControlAt(MousePosition) : nullptr;
	if (Hovered && Hovered->Kind == EStarControl::Slider)
	{
		SetSlider(Hovered->SliderIndex, SliderFraction(Hovered->SliderIndex) + Wheel * 0.01);
	}
	else if (StarView == EStarView::Preview && !(ControlsVisible() && PanelBox.IsInside(MousePosition)))
	{
		OrbitDistanceTarget = FMath::Clamp(OrbitDistanceTarget * FMath::Pow(0.92, Wheel), 0.45, 2.5);
	}
}

/** The draggable part of a slider row. Scale converts panel units to pixels. */
static FBox2D SliderTrack(const FStarControl& Control, double Scale)
{
	return FBox2D(
		FVector2D(Control.Box.Min.X + 74.0 * Scale, Control.Box.Min.Y),
		FVector2D(Control.Box.Max.X - 46.0 * Scale, Control.Box.Max.Y));
}

void AStarHUD::PressMouse()
{
	if (CalibrationPhase != EStarCalibration::Idle)
	{
		return;
	}
	if (bBlackout && !StarRecorder->Recording())
	{
		Execute(EStarCommand::ToggleBlackout);
		return;
	}
	if (bShortcutsOpen)
	{
		bShortcutsOpen = false;
		return;
	}

	if (ControlsVisible())
	{
		if (const FStarControl* Control = ControlAt(MousePosition))
		{
			if (Control->Kind == EStarControl::Slider)
			{
				DragKind = EStarDrag::Slider;
				DragIndex = Control->SliderIndex;
				DragMouse();
			}
			else
			{
				DragKind = EStarDrag::Button;
				PressedCommand = Control->Command;
			}
			return;
		}
		if (PanelBox.IsInside(MousePosition))
		{
			// The camera feed is laid out beside the panel, so the panel stays docked in that view.
			if (StarView != EStarView::CameraSetup)
			{
				DragKind = EStarDrag::Panel;
				DragOffset = PanelBox.Min - MousePosition;
			}
			return;
		}
		if (StarView != EStarView::Preview)
		{
			double Nearest = FMath::Square(HandleReach * UiScale);
			int32 Hit = INDEX_NONE;
			for (int32 Index = 0; Index < 4; ++Index)
			{
				const double Distance = FVector2D::DistSquared(HandlePosition(Index), MousePosition);
				if (Distance <= Nearest)
				{
					Nearest = Distance;
					Hit = Index;
				}
			}
			if (Hit != INDEX_NONE)
			{
				SelectedPoint = Hit;
				DragKind = EStarDrag::Point;
				DragIndex = Hit;
				DragOffset = PointToScreen(Hit) - MousePosition;
				UE_LOG(LogStarHUD, Display, TEXT("Dragging %s point"), PointNames[Hit]);
			}
			return;
		}
	}
	if (StarView == EStarView::Preview)
	{
		DragKind = EStarDrag::Orbit;
	}
}

void AStarHUD::DragMouse()
{
	switch (DragKind)
	{
	case EStarDrag::Panel:
	{
		const FVector2D Margin(ScreenMargin * UiScale, ScreenMargin * UiScale);
		const FVector2D Free = ScreenSize - Margin * 2.0 - PanelBox.GetSize();
		const FVector2D Origin = MousePosition + DragOffset - Margin;
		FVector2D& Anchor = PanelAnchors[static_cast<int32>(StarView)];
		if (Free.X > 1.0)
		{
			Anchor.X = FMath::Clamp(Origin.X / Free.X, 0.0, 1.0);
		}
		if (Free.Y > 1.0)
		{
			Anchor.Y = FMath::Clamp(Origin.Y / Free.Y, 0.0, 1.0);
		}
		break;
	}
	case EStarDrag::Slider:
	{
		const int32 Slider = DragIndex;
		const FStarControl* Control = Controls.FindByPredicate([Slider](const FStarControl& Candidate)
		{
			return Candidate.Kind == EStarControl::Slider && Candidate.SliderIndex == Slider;
		});
		if (Control)
		{
			const FBox2D Track = SliderTrack(*Control, PanelScale);
			SetSlider(Slider, (MousePosition.X - Track.Min.X) / FMath::Max(1.0, Track.GetSize().X));
		}
		break;
	}
	case EStarDrag::Point:
	{
		const FBox2D Area = PointArea();
		const FVector2D Size = Area.GetSize();
		if (Size.X > 1.0 && Size.Y > 1.0)
		{
			const FVector2D Local = MousePosition + DragOffset - Area.Min;
			MovePoint(DragIndex, FVector2D(Local.X / Size.X, Local.Y / Size.Y));
		}
		break;
	}
	case EStarDrag::Orbit:
		OrbitYawTarget -= (MousePosition.X - LastMousePosition.X) / ScreenSize.X * 160.0;
		break;
	default:
		break;
	}
}

void AStarHUD::ReleaseMouse()
{
	const EStarDrag Finished = DragKind;
	const EStarCommand Command = PressedCommand;
	DragKind = EStarDrag::None;
	PressedCommand = EStarCommand::None;

	if (Finished == EStarDrag::Button)
	{
		const FStarControl* Control = ControlsVisible() ? ControlAt(MousePosition) : nullptr;
		if (Control && Control->Command == Command)
		{
			Execute(Command);
		}
	}
	else if (Finished == EStarDrag::Point && EditPoints().IsValidIndex(DragIndex))
	{
		const FVector2D& Point = EditPoints()[DragIndex];
		UE_LOG(LogStarHUD, Display, TEXT("%s point set to %.4f, %.4f"), PointNames[DragIndex], Point.X, Point.Y);
	}
	else if (Finished == EStarDrag::Slider)
	{
		UE_LOG(LogStarHUD, Display, TEXT("Logo placed at %.3f, %.3f, width %.3f"), LogoCenter.X, LogoCenter.Y, LogoWidth);
	}
}

void AStarHUD::UpdateCursor(APlayerController& Controller) const
{
	EMouseCursor::Type Cursor = EMouseCursor::Default;
	if (IsClean() || bBlackout || (bControlsHidden && StarView != EStarView::Preview))
	{
		Cursor = EMouseCursor::None;
	}
	else if (DragKind == EStarDrag::Point)
	{
		Cursor = EMouseCursor::Crosshairs;
	}
	else if (ControlsVisible() && !bShortcutsOpen && ControlAt(MousePosition))
	{
		Cursor = EMouseCursor::Hand;
	}
	Controller.CurrentMouseCursor = Cursor;
}

// Commands

void AStarHUD::Execute(EStarCommand Command)
{
	const FCommandInfo* Info = FindCommand(Command);
	if (!Info)
	{
		return;
	}
	if (CalibrationPhase != EStarCalibration::Idle && Command != EStarCommand::Cancel)
	{
		UE_LOG(LogStarHUD, Display, TEXT("Ignored during calibration: %s"), Info->Label);
		return;
	}
	if ((StarRecorder->Recording() || RecordDelay >= 0.0) && !Info->bWhileRecording)
	{
		UE_LOG(LogStarHUD, Display, TEXT("Ignored while recording: %s"), Info->Label);
		return;
	}
	UE_LOG(LogStarHUD, Display, TEXT("Command: %s"), Info->Label);

	switch (Command)
	{
	case EStarCommand::ShowPreview:
		SetStarView(EStarView::Preview);
		break;
	case EStarCommand::ShowProjector:
		SetStarView(EStarView::Projector);
		break;
	case EStarCommand::ShowCamera:
		SetStarView(EStarView::CameraSetup);
		break;
	case EStarCommand::PlayPause:
		StarMedia->TogglePlay();
		break;
	case EStarCommand::OpenVideo:
	case EStarCommand::OpenLogo:
	{
		auto Closed = [Weak = TWeakObjectPtr<AStarHUD>(this)]()
		{
			if (AStarHUD* Self = Weak.Get())
			{
				Self->RestoreInputAfterDialog();
			}
		};
		if (Command == EStarCommand::OpenVideo)
		{
			StarMedia->OpenVideo(MoveTemp(Closed));
		}
		else
		{
			StarMedia->OpenLogo(MoveTemp(Closed));
		}
		break;
	}
	case EStarCommand::ClearLogo:
		StarMedia->ClearLogo();
		break;
	case EStarCommand::ResetDemo:
		StarMedia->ResetDemo();
		LogoCenter = FVector2D(0.5, 0.5);
		LogoWidth = 0.25;
		ApplyLogo();
		Notify(TEXT("Demo content restored. Projector corners are unchanged."));
		break;
	case EStarCommand::ResetView:
		// Return the short way round after several full turns.
		OrbitYaw = FRotator::NormalizeAxis(OrbitYaw);
		OrbitYawTarget = 0.0;
		OrbitDistanceTarget = 1.0;
		break;
	case EStarCommand::ToggleGrid:
		if (StarView == EStarView::Projector)
		{
			bGrid = !bGrid;
		}
		else
		{
			bGrid = true;
			SetStarView(EStarView::Projector);
		}
		break;
	case EStarCommand::ToggleBlackout:
		bBlackout = !bBlackout;
		DragKind = EStarDrag::None;
		if (bBlackout)
		{
			Notify(TEXT("Blackout. Press B or click to restore."), false, true);
		}
		else
		{
			ToastEnds = 0.0;
		}
		break;
	case EStarCommand::SaveMapping:
		if (SaveMapping())
		{
			Notify(TEXT("Projector corners saved"));
		}
		else
		{
			Notify(TEXT("Could not save corners to ") + MappingPath(), true);
		}
		break;
	case EStarCommand::LoadMapping:
		if (LoadMapping())
		{
			SetStarView(EStarView::Projector);
			Notify(TEXT("Projector corners loaded"));
		}
		else
		{
			Notify(TEXT("No usable saved corners found"), true);
		}
		break;
	case EStarCommand::ResetPoints:
		if (StarView == EStarView::CameraSetup)
		{
			CameraTargets = DefaultTargets();
			Notify(TEXT("Camera targets reset"));
		}
		else
		{
			ProjectorCorners = FullFrame();
			SetStarView(EStarView::Projector);
			Notify(TEXT("Projector corners reset to the full frame"));
		}
		break;
	case EStarCommand::NextPoint:
		SelectedPoint = (SelectedPoint + 1) % 4;
		break;
	case EStarCommand::ToggleCamera:
		StarCamera->Toggle();
		break;
	case EStarCommand::NextCamera:
		StarCamera->NextDevice();
		break;
	case EStarCommand::Calibrate:
		BeginCalibration();
		break;
	case EStarCommand::Record:
		ToggleRecording();
		break;
	case EStarCommand::Fullscreen:
		ToggleFullscreen();
		break;
	case EStarCommand::Shortcuts:
		bShortcutsOpen = !bShortcutsOpen;
		if (bShortcutsOpen)
		{
			bControlsHidden = false;
			bBlackout = false;
		}
		break;
	case EStarCommand::HideControls:
		bControlsHidden = !bControlsHidden;
		bShortcutsOpen = false;
		if (bControlsHidden)
		{
			Notify(TEXT("Controls hidden. Press H to show them."), false, true);
		}
		else
		{
			ToastEnds = 0.0;
		}
		break;
	case EStarCommand::Cancel:
		CancelCurrent();
		break;
	default:
		break;
	}
}

void AStarHUD::SetStarView(EStarView NewView)
{
	StarView = NewView;
	DragKind = EStarDrag::None;
	PressedCommand = EStarCommand::None;
}

void AStarHUD::CancelCurrent()
{
	if (CalibrationPhase != EStarCalibration::Idle)
	{
		FailCalibration(FString());
	}
	else if (RecordDelay >= 0.0)
	{
		RecordDelay = -1.0;
		Notify(TEXT("Recording cancelled"));
	}
	else if (StarRecorder->Recording())
	{
		StarRecorder->Stop();
	}
	else if (bShortcutsOpen)
	{
		bShortcutsOpen = false;
	}
	else if (bBlackout)
	{
		bBlackout = false;
		ToastEnds = 0.0;
	}
	else if (bControlsHidden)
	{
		bControlsHidden = false;
		ToastEnds = 0.0;
	}
}

void AStarHUD::ToggleFullscreen()
{
	if (APlayerController* Controller = GetOwningPlayerController())
	{
		Controller->ConsoleCommand(TEXT("FULLSCREEN"));
	}
}

bool AStarHUD::IsFullscreen() const
{
	const UGameViewportClient* ViewportClient = GetWorld() ? GetWorld()->GetGameViewport() : nullptr;
	return ViewportClient && ViewportClient->Viewport && ViewportClient->Viewport->IsFullscreen();
}

void AStarHUD::SmokeAction(FName ActionName)
{
	const FString Action = ActionName.ToString();
	UE_LOG(LogStarHUD, Display, TEXT("Smoke action: %s"), *Action);
	// A clip from -StarVideo stays on until both recordings are made, so that they show motion.
	FString Clip;
	const bool bClip = SmokeVideo.IsEmpty() && FParse::Value(FCommandLine::Get(), TEXT("-StarVideo="), Clip, false);
	if (Action == TEXT("ResetDemo"))
	{
		if (!bClip)
		{
			StarMedia->ResetDemo();
		}
		LogoCenter = FVector2D(0.5, 0.5);
		LogoWidth = 0.25;
		ApplyLogo();
		ProjectorCorners = FullFrame();
	}
	else if (Action == TEXT("ViewHero"))
	{
		OrbitYawTarget = 0.0;
		OrbitDistanceTarget = 1.0;
		SetStarView(EStarView::Preview);
	}
	else if (Action == TEXT("ViewWide"))
	{
		OrbitYawTarget = 32.0;
		OrbitDistanceTarget = 1.5;
		SetStarView(EStarView::Preview);
	}
	else if (Action == TEXT("EditMapping"))
	{
		ProjectorCorners = {FVector2D(0.12, 0.10), FVector2D(0.91, 0.04), FVector2D(0.84, 0.93), FVector2D(0.06, 0.82)};
		SetStarView(EStarView::Projector);
	}
	else if (Action == TEXT("CheckSavedMapping"))
	{
		const TArray<FVector2D> Expected = ProjectorCorners;
		bool bMatches = SaveMapping();
		ProjectorCorners = FullFrame();
		bMatches = LoadMapping() && bMatches;
		for (int32 Index = 0; Index < 4; ++Index)
		{
			bMatches = bMatches && ProjectorCorners[Index].Equals(Expected[Index], 1.0e-6);
		}
		StarSmoke::Check(bMatches, TEXT("Saved corners reload unchanged"));
	}
	else if (Action == TEXT("ResetMapping"))
	{
		ProjectorCorners = FullFrame();
		SetStarView(EStarView::Projector);
	}
	else if (Action == TEXT("RecordStart"))
	{
		StartRecording();
	}
	else if (Action == TEXT("CheckRecording"))
	{
		StarSmoke::Check(StarRecorder->Recording(), TEXT("Recorder is recording. ") + StarRecorder->Status());
		const FString Status = StarMedia->Status();
		StarSmoke::Check(!bClip || Status == FPaths::GetCleanFilename(Clip) + TEXT(" - playing"), TEXT("The clip is playing. ") + Status);
	}
	else if (Action == TEXT("RecordStop"))
	{
		StarRecorder->Stop();
	}
	else if (Action == TEXT("CheckStopped"))
	{
		StarSmoke::Check(StarRecorder->Status().StartsWith(TEXT("Saved")), TEXT("Recording is saved. ") + StarRecorder->Status());
	}
	else if (Action == TEXT("RecordCancel"))
	{
		StartRecording();
		StarRecorder->Stop();
	}
	else if (Action == TEXT("CheckCancelled"))
	{
		StarSmoke::Check(StarRecorder->Status() == TEXT("Recording cancelled"), TEXT("Recording is cancelled. ") + StarRecorder->Status());
	}
	else if (Action == TEXT("ShowControls"))
	{
		bSmokeControls = true;
	}
	else if (Action == TEXT("HideControls"))
	{
		bSmokeControls = false;
		bShortcutsOpen = false;
		bGrid = false;
	}
	else if (Action == TEXT("RecordToggle"))
	{
		Execute(EStarCommand::Record);
	}
	else if (Action == TEXT("PlayRecording"))
	{
		const FString Directory = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir() / TEXT("Movies"));
		TArray<FString> Files;
		SetStarView(EStarView::Projector);
		IFileManager::Get().FindFiles(Files, *(Directory / TEXT("StarSpace_Preview_*.mp4")), true, false);
		Files.Sort(); // names end in a timestamp
		SmokeVideo = Files.IsEmpty() ? FString() : Files.Last();
		StarSmoke::Check(StarMedia->LoadVideo(Directory / SmokeVideo), TEXT("Recording opens as a video. ") + StarMedia->Status());
	}
	else if (Action == TEXT("CheckVideo"))
	{
		const FString Status = StarMedia->Status();
		StarSmoke::Check(!SmokeVideo.IsEmpty() && Status == SmokeVideo + TEXT(" - playing"), TEXT("Video is playing. ") + Status);
	}
	else if (Action == TEXT("ControlsProjector"))
	{
		bGrid = true;
		SetStarView(EStarView::Projector);
	}
	else if (Action == TEXT("ControlsCamera"))
	{
		SetStarView(EStarView::CameraSetup);
	}
	else if (Action == TEXT("ControlsShortcuts"))
	{
		bShortcutsOpen = true;
	}
	else
	{
		StarSmoke::Check(false, TEXT("Unknown smoke action ") + Action);
	}
}

// Recording and calibration

void AStarHUD::ToggleRecording()
{
	if (RecordDelay >= 0.0)
	{
		CancelCurrent();
	}
	else if (StarRecorder->Recording())
	{
		StarRecorder->Stop();
	}
	else if (StarView == EStarView::CameraSetup)
	{
		Notify(TEXT("Switch to Preview or Projector to record"), true);
	}
	else
	{
		bShortcutsOpen = false;
		RecordDelay = RecordNoticeSeconds;
		Notify(TEXT("Recording starts now. Press R to stop."), false, true);
	}
}

void AStarHUD::StartRecording()
{
	RecordDelay = -1.0;
	ToastEnds = 0.0;
	const FString Label = StarView == EStarView::Projector ? TEXT("Projector") : TEXT("Preview");
	StarRecorder->Start(GetWorld()->GetGameViewport(), Label);
	bWasRecording = StarRecorder->Recording();
	bWasRecorderBusy = StarRecorder->Busy();
	UE_LOG(LogStarHUD, Display, TEXT("Recorder: %s"), *StarRecorder->Status());
	if (!bWasRecording)
	{
		Notify(TEXT("Recording did not start. ") + StarRecorder->Status(), true);
	}
}

void AStarHUD::TickRecording(float DeltaSeconds)
{
	// One message when capture ends, and one when the file is saved or lost.
	const bool bRecording = StarRecorder->Recording();
	const bool bBusy = StarRecorder->Busy();
	if ((bWasRecording && !bRecording) || (bWasRecorderBusy && !bBusy))
	{
		Notify(StarRecorder->Status(), StarRecorder->Failed());
	}
	bWasRecording = bRecording;
	bWasRecorderBusy = bBusy;

	if (RecordDelay > RecordClearSeconds)
	{
		// Stop at the threshold so at least one clean frame is drawn, however long this frame took.
		RecordDelay = FMath::Max(RecordDelay - DeltaSeconds, RecordClearSeconds);
	}
	else if (RecordDelay >= 0.0)
	{
		RecordDelay -= DeltaSeconds;
		if (RecordDelay < 0.0)
		{
			StartRecording();
		}
	}
}

void AStarHUD::BeginCalibration()
{
	if (StarView != EStarView::CameraSetup)
	{
		SetStarView(EStarView::CameraSetup);
		Notify(TEXT("Place the four targets, then press Enter to calibrate"));
		return;
	}
	if (!StarCamera->Active() || !StarCamera->Preview())
	{
		Notify(TEXT("Calibration needs a live camera. ") + StarCamera->Status(), true);
		return;
	}
	bShortcutsOpen = false;
	bBlackout = false;
	DragKind = EStarDrag::None;
	bRestoreWindowed = !IsFullscreen();
	if (bRestoreWindowed)
	{
		ToggleFullscreen();
	}
	CalibrationPhase = EStarCalibration::Settling;
	CalibrationPhaseStart = Now();
}

void AStarHUD::TickCalibration()
{
	if (CalibrationPhase == EStarCalibration::Settling)
	{
		if (Now() - CalibrationPhaseStart < CalibrationSettleSeconds || Now() - LastResizeTime < CalibrationStableSeconds)
		{
			return;
		}
		if (!StarCamera->Active())
		{
			FailCalibration(TEXT("The camera stopped. ") + StarCamera->Status());
			return;
		}
		if (!IsFullscreen())
		{
			UE_LOG(LogStarHUD, Warning, TEXT("Calibrating in a window: fullscreen was not entered"));
		}
		CalibrationPhase = EStarCalibration::Running;
		CalibrationSize = ScreenSize;
		StarCamera->Calibrate(CameraTargets);
		UE_LOG(LogStarHUD, Display, TEXT("Calibration started at %.0fx%.0f"), ScreenSize.X, ScreenSize.Y);
	}
	else if (CalibrationPhase == EStarCalibration::Running)
	{
		TArray<FVector2D> Result;
		if (StarCamera->TakeResult(Result))
		{
			if (!IsUsableQuad(Result))
			{
				FailCalibration(TEXT("Calibration did not find a usable shape. Check the targets and try again."));
				return;
			}
			CalibrationPhase = EStarCalibration::Idle;
			bRestoreWindowed = false;
			ProjectorCorners = Result;
			bControlsHidden = false;
			SetStarView(EStarView::Projector);
			for (int32 Index = 0; Index < 4; ++Index)
			{
				UE_LOG(LogStarHUD, Display, TEXT("Calibrated %s: %.4f, %.4f"), PointNames[Index], Result[Index].X, Result[Index].Y);
			}
			Notify(TEXT("Calibration applied. Press S to save these corners."));
		}
		else if (!StarCamera->Calibrating())
		{
			FailCalibration(TEXT("Calibration failed. ") + StarCamera->Status());
		}
		else if (!ScreenSize.Equals(CalibrationSize, 0.5))
		{
			FailCalibration(TEXT("The window changed size during calibration. Try again."));
		}
	}
}

/** Ends calibration without a result. An empty reason means the user cancelled. */
void AStarHUD::FailCalibration(const FString& Reason)
{
	if (CalibrationPhase == EStarCalibration::Running)
	{
		StarCamera->Cancel();
	}
	CalibrationPhase = EStarCalibration::Idle;
	if (bRestoreWindowed && IsFullscreen())
	{
		ToggleFullscreen();
	}
	bRestoreWindowed = false;
	bControlsHidden = false;
	SetStarView(EStarView::CameraSetup);
	Notify(Reason.IsEmpty() ? FString(TEXT("Calibration cancelled")) : Reason, !Reason.IsEmpty());
}

// Mapping

bool AStarHUD::SaveMapping() const
{
	FString Text;
	for (const FVector2D& Corner : ProjectorCorners)
	{
		Text += FString::Printf(TEXT("%.8f %.8f\n"), Corner.X, Corner.Y);
	}
	const FString Path = MappingPath();
	IFileManager::Get().MakeDirectory(*FPaths::GetPath(Path), true);
	const bool bSaved = FFileHelper::SaveStringToFile(Text, *Path);
	UE_LOG(LogStarHUD, Display, TEXT("Corners %s: %s"), bSaved ? TEXT("saved") : TEXT("not saved"), *Path);
	return bSaved;
}

bool AStarHUD::LoadMapping()
{
	TArray<FString> Lines;
	if (!FFileHelper::LoadFileToStringArray(Lines, *MappingPath()))
	{
		return false;
	}
	TArray<FVector2D> Loaded;
	for (const FString& Line : Lines)
	{
		TArray<FString> Fields;
		Line.ParseIntoArrayWS(Fields);
		if (Fields.IsEmpty())
		{
			continue;
		}
		if (Fields.Num() != 2 || !Fields[0].IsNumeric() || !Fields[1].IsNumeric())
		{
			return false;
		}
		Loaded.Emplace(FCString::Atod(*Fields[0]), FCString::Atod(*Fields[1]));
	}
	if (!IsUsableQuad(Loaded))
	{
		return false;
	}
	ProjectorCorners = Loaded;
	UE_LOG(LogStarHUD, Display, TEXT("Corners loaded: %s"), *MappingPath());
	return true;
}

void AStarHUD::SetSlider(int32 Index, double Fraction)
{
	const double Value = FMath::Clamp(Fraction, 0.0, 1.0);
	switch (Index)
	{
	case 0:
		LogoCenter.X = Value;
		break;
	case 1:
		LogoCenter.Y = Value;
		break;
	default:
		LogoWidth = FMath::Lerp(MinLogoWidth, 1.0, Value);
		break;
	}
	ApplyLogo();
}

double AStarHUD::SliderFraction(int32 Index) const
{
	switch (Index)
	{
	case 0:
		return LogoCenter.X;
	case 1:
		return LogoCenter.Y;
	default:
		return (LogoWidth - MinLogoWidth) / (1.0 - MinLogoWidth);
	}
}

void AStarHUD::ApplyLogo()
{
	StarMedia->SetLogo(LogoCenter, static_cast<float>(LogoWidth));
}

/** Rejects a move that would fold the quad, so the mapping always stays solvable. */
bool AStarHUD::MovePoint(int32 Index, const FVector2D& Position)
{
	// Projector corners may sit off screen. Camera targets must stay inside the image.
	const bool bCamera = StarView == EStarView::CameraSetup;
	const double Low = bCamera ? 0.0 : -0.5;
	const double High = bCamera ? 1.0 : 1.5;
	TArray<FVector2D> Candidate = EditPoints();
	Candidate[Index] = FVector2D(FMath::Clamp(Position.X, Low, High), FMath::Clamp(Position.Y, Low, High));
	if (!IsUsableQuad(Candidate))
	{
		return false;
	}
	EditPoints() = Candidate;
	return true;
}

TArray<FVector2D>& AStarHUD::EditPoints()
{
	return StarView == EStarView::CameraSetup ? CameraTargets : ProjectorCorners;
}

const TArray<FVector2D>& AStarHUD::EditPoints() const
{
	return StarView == EStarView::CameraSetup ? CameraTargets : ProjectorCorners;
}

// Layout

/** True when nothing but the view itself may be drawn. */
bool AStarHUD::IsClean() const
{
	return (bSmokeMode && !bSmokeControls)
		|| CalibrationPhase != EStarCalibration::Idle
		|| StarRecorder->Recording()
		|| (RecordDelay >= 0.0 && RecordDelay <= RecordClearSeconds);
}

bool AStarHUD::ControlsVisible() const
{
	return !IsClean() && !bControlsHidden && !bBlackout;
}

bool AStarHUD::IsCommandOn(EStarCommand Command) const
{
	switch (Command)
	{
	case EStarCommand::ShowPreview:
		return StarView == EStarView::Preview;
	case EStarCommand::ShowProjector:
		return StarView == EStarView::Projector;
	case EStarCommand::ShowCamera:
		return StarView == EStarView::CameraSetup;
	case EStarCommand::ToggleGrid:
		return bGrid;
	case EStarCommand::ToggleCamera:
		return StarCamera->Active();
	case EStarCommand::Fullscreen:
		return IsFullscreen();
	case EStarCommand::Shortcuts:
		return bShortcutsOpen;
	default:
		return false;
	}
}

/** Lays the panel out in panel units, then scales and places it so it always fits the window. */
void AStarHUD::BuildControls()
{
	Controls.Reset();
	UiScale = FMath::Clamp(FMath::Min(ScreenSize.X / 1600.0, ScreenSize.Y / 900.0), 0.75, 3.0);

	const double Left = PanelPadding;
	const double Right = PanelWidth - PanelPadding;
	double Y = HeaderHeight;

	const auto Add = [this](EStarControl Kind, EStarCommand Command, const FString& Label, const FBox2D& Box)
	{
		FStarControl& Control = Controls.AddDefaulted_GetRef();
		Control.Kind = Kind;
		Control.Command = Command;
		Control.Label = Label;
		Control.Box = Box;
	};
	const auto Row = [&](EStarControl Kind, const TArray<EStarCommand>& Commands, double Height)
	{
		const double Gap = 6.0;
		const double Width = (Right - Left - Gap * (Commands.Num() - 1)) / Commands.Num();
		for (int32 Index = 0; Index < Commands.Num(); ++Index)
		{
			const double X = Left + Index * (Width + Gap);
			const FCommandInfo* Info = FindCommand(Commands[Index]);
			Add(Kind, Commands[Index], Info ? FString(Info->Label) : FString(), FBox2D(FVector2D(X, Y), FVector2D(X + Width, Y + Height)));
		}
		Y += Height + Gap;
	};
	const auto Line = [&](EStarControl Kind, const FString& Label, double Height)
	{
		Add(Kind, EStarCommand::None, Label, FBox2D(FVector2D(Left, Y), FVector2D(Right, Y + Height)));
		Y += Height;
	};

	Row(EStarControl::Tab, {EStarCommand::ShowPreview, EStarCommand::ShowProjector, EStarCommand::ShowCamera}, 32.0);

	if (StarView != EStarView::CameraSetup)
	{
		Line(EStarControl::Section, TEXT("CONTENT"), 26.0);
		Row(EStarControl::Button, {EStarCommand::OpenVideo, EStarCommand::OpenLogo}, 30.0);
		Row(EStarControl::Button, {EStarCommand::PlayPause, EStarCommand::ClearLogo}, 30.0);
		Row(EStarControl::Button, {EStarCommand::ResetDemo}, 30.0);
		for (int32 Index = 0; Index < 3; ++Index)
		{
			Line(EStarControl::Slider, SliderNames[Index], 24.0);
			Controls.Last().SliderIndex = Index;
		}
	}

	switch (StarView)
	{
	case EStarView::Preview:
		Line(EStarControl::Section, TEXT("PREVIEW"), 26.0);
		Row(EStarControl::Button, {EStarCommand::ResetView, EStarCommand::ToggleBlackout}, 30.0);
		Line(EStarControl::Hint, TEXT("Drag to orbit. Scroll to zoom."), 18.0);
		break;
	case EStarView::Projector:
		Line(EStarControl::Section, TEXT("PROJECTOR"), 26.0);
		Row(EStarControl::Button, {EStarCommand::ToggleGrid, EStarCommand::ToggleBlackout}, 30.0);
		Row(EStarControl::Button, {EStarCommand::SaveMapping, EStarCommand::LoadMapping}, 30.0);
		Row(EStarControl::Button, {EStarCommand::ResetPoints, EStarCommand::NextPoint}, 30.0);
		Line(EStarControl::Hint, FString(TEXT("Drag corners. Arrows nudge: ")) + FString(PointNames[SelectedPoint]).ToLower(), 18.0);
		Line(EStarControl::Hint, TEXT("Shift nudges 10x. Drag this panel to move it."), 18.0);
		break;
	case EStarView::CameraSetup:
		Line(EStarControl::Section, TEXT("CAMERA SETUP"), 26.0);
		Row(EStarControl::Button, {EStarCommand::ToggleCamera}, 30.0);
		Row(EStarControl::Button, {EStarCommand::NextCamera}, 30.0);
		Row(EStarControl::Button, {EStarCommand::ResetPoints, EStarCommand::NextPoint}, 30.0);
		Line(EStarControl::Hint, TEXT("1. Put this window on the projector."), 18.0);
		Line(EStarControl::Hint, TEXT("2. Aim the camera at the whole building."), 18.0);
		Line(EStarControl::Hint, TEXT("3. Drag the points to the target corners."), 18.0);
		Line(EStarControl::Hint, TEXT("4. Calibrate. Esc cancels."), 24.0);
		Row(EStarControl::Button, {EStarCommand::Calibrate}, 34.0);
		break;
	}

	Line(EStarControl::Section, TEXT("OUTPUT"), 26.0);
	if (StarView == EStarView::CameraSetup)
	{
		Row(EStarControl::Button, {EStarCommand::Fullscreen}, 30.0);
	}
	else
	{
		Row(EStarControl::Button, {EStarCommand::Record, EStarCommand::Fullscreen}, 30.0);
	}
	Row(EStarControl::Button, {EStarCommand::Shortcuts, EStarCommand::HideControls}, 30.0);

	Y += 4.0;
	if (StarView == EStarView::CameraSetup)
	{
		Line(EStarControl::Status, StarCamera->Status(), 18.0);
	}
	else
	{
		Line(EStarControl::Status, StarMedia->Status(), 18.0);
		Line(EStarControl::Status, StarRecorder->Status(), 18.0);
	}
	const FVector2D Units(PanelWidth, Y + 12.0);

	const FVector2D Margin(ScreenMargin * UiScale, ScreenMargin * UiScale);
	const FVector2D Room = ScreenSize - Margin * 2.0;
	PanelScale = FMath::Max(0.1, FMath::Min3(UiScale, Room.X / Units.X, Room.Y / Units.Y));
	const FVector2D Size = Units * PanelScale;
	const FVector2D Free(FMath::Max(0.0, Room.X - Size.X), FMath::Max(0.0, Room.Y - Size.Y));
	const FVector2D Origin = Margin + Free * PanelAnchors[static_cast<int32>(StarView)];
	PanelBox = FBox2D(Origin, Origin + Size);
	for (FStarControl& Control : Controls)
	{
		Control.Box = FBox2D(Origin + Control.Box.Min * PanelScale, Origin + Control.Box.Max * PanelScale);
	}
}

const FStarControl* AStarHUD::ControlAt(const FVector2D& Position) const
{
	return Controls.FindByPredicate([&Position](const FStarControl& Control)
	{
		const bool bInteractive = Control.Kind == EStarControl::Tab || Control.Kind == EStarControl::Button || Control.Kind == EStarControl::Slider;
		return bInteractive && Control.Box.IsInside(Position);
	});
}

/** The screen area that normalized points refer to: the full projector frame, or the letterboxed camera feed. */
FBox2D AStarHUD::PointArea() const
{
	const FBox2D Full(FVector2D::ZeroVector, ScreenSize);
	if (StarView != EStarView::CameraSetup)
	{
		return Full;
	}

	FBox2D Room = Full;
	if (ControlsVisible())
	{
		const double Margin = ScreenMargin * UiScale;
		Room = FBox2D(FVector2D(PanelBox.Max.X + Margin, Margin), ScreenSize - FVector2D(Margin, Margin));
	}
	const FVector2D RoomSize(FMath::Max(1.0, Room.Max.X - Room.Min.X), FMath::Max(1.0, Room.Max.Y - Room.Min.Y));
	double Aspect = 16.0 / 9.0;
	if (const UTexture2D* Feed = StarCamera->Preview())
	{
		if (Feed->GetSizeX() > 0 && Feed->GetSizeY() > 0)
		{
			Aspect = static_cast<double>(Feed->GetSizeX()) / Feed->GetSizeY();
		}
	}
	const FVector2D Size = RoomSize.X / RoomSize.Y > Aspect
		? FVector2D(RoomSize.Y * Aspect, RoomSize.Y)
		: FVector2D(RoomSize.X, RoomSize.X / Aspect);
	const FVector2D Origin = Room.Min + (RoomSize - Size) * 0.5;
	return FBox2D(Origin, Origin + Size);
}

FVector2D AStarHUD::PointToScreen(int32 Index) const
{
	const FBox2D Area = PointArea();
	return Area.Min + EditPoints()[Index] * Area.GetSize();
}

/** Handles stay fully on screen even when the corner sits on, or beyond, the edge. */
FVector2D AStarHUD::HandlePosition(int32 Index) const
{
	const FVector2D Point = PointToScreen(Index);
	const double Inset = (HandleRadius + 5.0) * UiScale;
	return FVector2D(
		FMath::Clamp(Point.X, Inset, FMath::Max(Inset, ScreenSize.X - Inset)),
		FMath::Clamp(Point.Y, Inset, FMath::Max(Inset, ScreenSize.Y - Inset)));
}

// Painting

void AStarHUD::DrawHUD()
{
	Super::DrawHUD();
	APlayerController* Controller = GetOwningPlayerController();
	if (!Canvas || !Controller || !StarMedia.IsValid())
	{
		return;
	}

	const FVector2D CanvasSize(Canvas->ClipX, Canvas->ClipY);
	if (!CanvasSize.Equals(ScreenSize, 0.5))
	{
		ScreenSize = CanvasSize;
		LastResizeTime = Now();
		UE_LOG(LogStarHUD, Display, TEXT("View size %.0fx%.0f"), ScreenSize.X, ScreenSize.Y);
	}
	if (ScreenSize.X >= 1.0 && ScreenSize.Y >= 1.0)
	{
		BuildControls();
		PaintView();
	}

	StarSmoke::Tick(Controller, [this](FName ActionName) { SmokeAction(ActionName); });
}

void AStarHUD::PaintView()
{
	const FPainter Painter{*Canvas};
	const FBox2D Full(FVector2D::ZeroVector, ScreenSize);

	if (CalibrationPhase != EStarCalibration::Idle)
	{
		Painter.Fill(Full, FLinearColor::Black);
		if (CalibrationPhase == EStarCalibration::Running)
		{
			StarCamera->DrawPattern(Canvas);
		}
		return;
	}
	if (bBlackout)
	{
		Painter.Fill(Full, FLinearColor::Black);
		PaintToast();
		return;
	}

	if (StarView == EStarView::Projector)
	{
		PaintProjector();
	}
	else if (StarView == EStarView::CameraSetup)
	{
		PaintCamera();
	}

	if (ControlsVisible())
	{
		if (StarView != EStarView::Preview)
		{
			PaintPoints();
		}
		PaintPanel();
	}
	PaintToast();
	if (bShortcutsOpen && ControlsVisible())
	{
		PaintShortcuts();
	}
}

void AStarHUD::PaintProjector()
{
	const FPainter Painter{*Canvas};
	Painter.Fill(FBox2D(FVector2D::ZeroVector, ScreenSize), FLinearColor::Black);

	TArray<FVector2D> Quad = ProjectorCorners;
	for (FVector2D& Corner : Quad)
	{
		Corner *= ScreenSize;
	}
	if (const UTextureRenderTarget2D* MediaTexture = StarMedia->Texture())
	{
		Painter.WarpedTexture(*MediaTexture, FHomography(Quad), bGrid ? 0.12f : 1.0f);
	}
	if (bGrid)
	{
		PaintGrid();
	}
}

void AStarHUD::PaintGrid()
{
	const FPainter Painter{*Canvas};
	const FHomography Homography(ProjectorCorners);
	const auto ToScreen = [this, &Homography](double U, double V) { return Homography.Map(U, V) * ScreenSize; };
	const double Thin = FMath::Max(1.0, 1.5 * UiScale);

	constexpr int32 Columns = 16;
	constexpr int32 Rows = 9;
	for (int32 Column = 1; Column < Columns; ++Column)
	{
		const double U = static_cast<double>(Column) / Columns;
		Painter.Line(ToScreen(U, 0.0), ToScreen(U, 1.0), Paper(0.55f), Thin);
	}
	for (int32 Row = 1; Row < Rows; ++Row)
	{
		const double V = static_cast<double>(Row) / Rows;
		Painter.Line(ToScreen(0.0, V), ToScreen(1.0, V), Paper(0.55f), Thin);
	}
	Painter.Line(ToScreen(0.0, 0.0), ToScreen(1.0, 1.0), Gold(0.6f), Thin);
	Painter.Line(ToScreen(1.0, 0.0), ToScreen(0.0, 1.0), Gold(0.6f), Thin);
	Painter.Line(ToScreen(0.5, 0.0), ToScreen(0.5, 1.0), Gold(), Thin * 2.0);
	Painter.Line(ToScreen(0.0, 0.5), ToScreen(1.0, 0.5), Gold(), Thin * 2.0);
	Painter.Polyline({ToScreen(0.0, 0.0), ToScreen(1.0, 0.0), ToScreen(1.0, 1.0), ToScreen(0.0, 1.0), ToScreen(0.0, 0.0)}, Paper(), Thin * 3.0);

	// A true circle in media space: it looks round on the building only when the mapping is right.
	double Aspect = 16.0 / 9.0;
	if (const UTextureRenderTarget2D* MediaTexture = StarMedia->Texture())
	{
		if (MediaTexture->SizeX > 0 && MediaTexture->SizeY > 0)
		{
			Aspect = static_cast<double>(MediaTexture->SizeX) / MediaTexture->SizeY;
		}
	}
	const double RadiusV = 0.4 * FMath::Min(1.0, Aspect);
	const double RadiusU = RadiusV / Aspect;
	constexpr int32 Segments = 96;
	TArray<FVector2D> Circle;
	Circle.Reserve(Segments + 1);
	for (int32 Index = 0; Index <= Segments; ++Index)
	{
		const double Angle = UE_DOUBLE_TWO_PI * Index / Segments;
		Circle.Add(ToScreen(0.5 + FMath::Cos(Angle) * RadiusU, 0.5 + FMath::Sin(Angle) * RadiusV));
	}
	Painter.Polyline(Circle, Paper(), Thin * 2.0);
}

void AStarHUD::PaintCamera()
{
	const FPainter Painter{*Canvas};
	Painter.Fill(FBox2D(FVector2D::ZeroVector, ScreenSize), Ink());
	const FBox2D Area = PointArea();
	const UTexture2D* Feed = StarCamera->Preview();
	if (Feed && StarCamera->Active())
	{
		Painter.Texture(*Feed, Area);
		return;
	}

	Painter.Fill(Area, Paper(0.04f));
	Painter.Frame(Area, Paper(0.12f), UiScale);
	if (ControlsVisible())
	{
		const FVector2D Center = Area.GetCenter();
		const double HalfWidth = Area.GetSize().X * 0.45;
		const double Unit = UiScale;
		const bool bStarting = StarCamera->Active();
		const FString Title = bStarting ? TEXT("Waiting for the camera") : TEXT("Camera is off");
		const FString Detail = bStarting ? StarCamera->Status() : FString(TEXT("Press C to turn it on"));
		const FBox2D TitleBox(FVector2D(Center.X - HalfWidth, Center.Y - 28.0 * Unit), FVector2D(Center.X + HalfWidth, Center.Y));
		const FBox2D DetailBox(FVector2D(Center.X - HalfWidth, Center.Y + 4.0 * Unit), FVector2D(Center.X + HalfWidth, Center.Y + 28.0 * Unit));
		Painter.Text(Title, TitleBox, MakeFont(22.0 * Unit, true), Paper(), EAlign::Center);
		Painter.Text(Detail, DetailBox, MakeFont(14.0 * Unit), Muted(), EAlign::Center);
	}
}

void AStarHUD::PaintPoints()
{
	if (StarView == EStarView::CameraSetup && !(StarCamera->Active() && StarCamera->Preview()))
	{
		return;
	}
	const FPainter Painter{*Canvas};
	const double Unit = UiScale;
	TArray<FVector2D> Outline;
	for (int32 Index = 0; Index <= 4; ++Index)
	{
		Outline.Add(PointToScreen(Index % 4));
	}
	Painter.Polyline(Outline, Ink(0.7f), 4.0 * Unit);
	Painter.Polyline(Outline, Gold(), 1.5 * Unit);

	const FSlateFontInfo LabelFont = MakeFont(12.0 * Unit, true);
	const FVector2D Middle = PointArea().GetCenter();
	for (int32 Index = 0; Index < 4; ++Index)
	{
		const FVector2D Handle = HandlePosition(Index);
		const bool bSelected = Index == SelectedPoint;
		const double Radius = HandleRadius * Unit;
		Painter.Disc(Handle, Radius + 3.0 * Unit, Ink(0.85f));
		Painter.Disc(Handle, Radius, bSelected ? Gold() : Paper());
		if (!bSelected)
		{
			Painter.Disc(Handle, Radius - 3.0 * Unit, Ink());
		}

		// Labels open toward the middle of the view, so they are never cut off.
		const FString Label = PointNames[Index];
		const FVector2D TextSize = MeasureText(Label, LabelFont);
		const FVector2D BoxSize(TextSize.X + 14.0 * Unit, 22.0 * Unit);
		const double Offset = Radius + 9.0 * Unit;
		const double LabelX = Handle.X < Middle.X ? Handle.X + Offset : Handle.X - Offset - BoxSize.X;
		const double LabelY = FMath::Clamp(Handle.Y - BoxSize.Y * 0.5, 0.0, FMath::Max(0.0, ScreenSize.Y - BoxSize.Y));
		const FBox2D LabelBox(FVector2D(LabelX, LabelY), FVector2D(LabelX + BoxSize.X, LabelY + BoxSize.Y));
		Painter.Fill(LabelBox, Ink(0.85f));
		Painter.Text(Label, FBox2D(LabelBox.Min + FVector2D(6.0 * Unit, 0.0), LabelBox.Max), LabelFont, bSelected ? Gold() : Paper());
	}
}

void AStarHUD::PaintPanel()
{
	const FPainter Painter{*Canvas};
	const double Unit = PanelScale;
	Painter.Fill(PanelBox, Ink(0.94f));
	Painter.Frame(PanelBox, Paper(0.14f), Unit);
	Painter.Fill(FBox2D(PanelBox.Min, FVector2D(PanelBox.Max.X, PanelBox.Min.Y + 2.0 * Unit)), Gold());

	const FBox2D Header(
		PanelBox.Min + FVector2D(PanelPadding, 4.0) * Unit,
		FVector2D(PanelBox.Max.X - PanelPadding * Unit, PanelBox.Min.Y + (HeaderHeight - 2.0) * Unit));
	Painter.Text(TEXT("StarSpace"), Header, MakeFont(18.0 * Unit, true), Paper());
	if (StarCamera->Active())
	{
		const FSlateFontInfo Font = MakeFont(12.0 * Unit);
		const FString Label = TEXT("Camera on");
		Painter.Text(Label, Header, Font, Paper(), EAlign::Right);
		Painter.Disc(FVector2D(Header.Max.X - MeasureText(Label, Font).X - 10.0 * Unit, Header.GetCenter().Y), 3.5 * Unit, Red());
	}
	for (const FStarControl& Control : Controls)
	{
		PaintControl(Control);
	}
}

void AStarHUD::PaintControl(const FStarControl& Control)
{
	const FPainter Painter{*Canvas};
	const double Unit = PanelScale;
	const FBox2D& Box = Control.Box;
	const bool bHovered = !bShortcutsOpen && Box.IsInside(MousePosition) && (DragKind == EStarDrag::None || DragKind == EStarDrag::Button);
	const bool bPressed = DragKind == EStarDrag::Button && PressedCommand == Control.Command;
	const bool bOn = IsCommandOn(Control.Command);

	switch (Control.Kind)
	{
	case EStarControl::Tab:
		Painter.Fill(Box, bOn ? Gold() : Paper(bPressed ? 0.22f : bHovered ? 0.15f : 0.07f));
		Painter.Text(Control.Label, Box, MakeFont(13.0 * Unit, true), bOn ? Ink() : Paper(), EAlign::Center);
		break;

	case EStarControl::Button:
	{
		const bool bPrimary = Control.Command == EStarCommand::Calibrate && StarCamera->Active();
		FLinearColor Background = Paper(bPressed ? 0.22f : bHovered ? 0.15f : 0.07f);
		if (bPrimary)
		{
			Background = Gold(bPressed ? 0.8f : bHovered ? 0.9f : 1.0f);
		}
		else if (bOn)
		{
			Background = Gold(bHovered ? 0.24f : 0.16f);
		}
		Painter.Fill(Box, Background);
		if (bOn && !bPrimary)
		{
			Painter.Frame(Box, Gold(0.8f), Unit);
		}

		const FCommandInfo* Info = FindCommand(Control.Command);
		const FString KeyLabel = Info ? FString(Info->KeyLabel) : FString();
		const FSlateFontInfo KeyFont = MakeFont(11.0 * Unit);
		const double KeyWidth = MeasureText(KeyLabel, KeyFont).X + 1.0;
		FBox2D Inner(FVector2D(Box.Min.X + 10.0 * Unit, Box.Min.Y), FVector2D(Box.Max.X - 9.0 * Unit, Box.Max.Y));
		Painter.Text(KeyLabel, FBox2D(FVector2D(Inner.Max.X - KeyWidth, Inner.Min.Y), Inner.Max), KeyFont, bPrimary ? Ink() : Muted(), EAlign::Right);
		Inner.Max.X -= KeyWidth + 6.0 * Unit;
		if (Control.Command == EStarCommand::Record)
		{
			Painter.Disc(FVector2D(Inner.Min.X + 4.0 * Unit, Box.GetCenter().Y), 4.5 * Unit, Red());
			Inner.Min.X += 15.0 * Unit;
		}
		Painter.Text(Control.Label, Inner, MakeFont(13.0 * Unit, bPrimary), bPrimary ? Ink() : bOn ? Gold() : Paper());
		break;
	}

	case EStarControl::Slider:
	{
		const FBox2D Track = SliderTrack(Control, Unit);
		const bool bActive = DragKind == EStarDrag::Slider && DragIndex == Control.SliderIndex;
		const double Fraction = SliderFraction(Control.SliderIndex);
		const double CenterY = Box.GetCenter().Y;
		const double KnobX = FMath::Lerp(Track.Min.X, Track.Max.X, Fraction);
		const double Half = 1.5 * Unit;
		Painter.Text(Control.Label, FBox2D(Box.Min, FVector2D(Track.Min.X - 6.0 * Unit, Box.Max.Y)), MakeFont(12.0 * Unit), Paper());
		Painter.Fill(FBox2D(FVector2D(Track.Min.X, CenterY - Half), FVector2D(Track.Max.X, CenterY + Half)), Paper(0.18f));
		if (KnobX - Track.Min.X >= 1.0)
		{
			Painter.Fill(FBox2D(FVector2D(Track.Min.X, CenterY - Half), FVector2D(KnobX, CenterY + Half)), Gold());
		}
		Painter.Disc(FVector2D(KnobX, CenterY), (bActive || bHovered ? 7.0 : 5.5) * Unit, bActive ? Gold() : Paper());

		const double Shown = Control.SliderIndex == 2 ? LogoWidth : Fraction;
		const FString Value = FString::Printf(TEXT("%d%%"), FMath::RoundToInt32(Shown * 100.0));
		Painter.Text(Value, FBox2D(FVector2D(Track.Max.X + 9.0 * Unit, Box.Min.Y), Box.Max), MakeFont(12.0 * Unit), Muted(), EAlign::Right);
		break;
	}

	case EStarControl::Section:
		Painter.Text(Control.Label, FBox2D(Box.Min + FVector2D(0.0, 4.0 * Unit), Box.Max), MakeFont(11.0 * Unit, true), Gold());
		break;

	case EStarControl::Hint:
		Painter.Text(Control.Label, Box, MakeFont(12.0 * Unit), Muted());
		break;

	case EStarControl::Status:
		Painter.Text(Control.Label, Box, MakeFont(12.0 * Unit), Paper(0.9f));
		break;
	}
}

void AStarHUD::PaintToast()
{
	const double Remaining = ToastEnds - Now();
	if (Remaining <= 0.0 || ToastText.IsEmpty() || IsClean() || (!ControlsVisible() && !bToastWhenHidden))
	{
		return;
	}
	const FPainter Painter{*Canvas};
	const double Unit = UiScale;
	const double Margin = ScreenMargin * Unit;
	const FSlateFontInfo Font = MakeFont(15.0 * Unit);
	const double Padding = 18.0 * Unit;
	const double Height = 42.0 * Unit;
	const double Natural = MeasureText(ToastText, Font).X + Padding * 2.0;

	// Centered at the bottom, or in the wider space beside the panel when the two would touch.
	double RoomLeft = Margin;
	double RoomRight = ScreenSize.X - Margin;
	const double Width = FMath::Min(Natural, RoomRight - RoomLeft);
	const double Top = ScreenSize.Y - Margin - Height;
	const FBox2D Centered(FVector2D((ScreenSize.X - Width) * 0.5, Top), FVector2D((ScreenSize.X + Width) * 0.5, Top + Height));
	if (ControlsVisible() && Centered.Intersect(PanelBox.ExpandBy(Margin * 0.5)))
	{
		if (PanelBox.Min.X > ScreenSize.X - PanelBox.Max.X)
		{
			RoomRight = PanelBox.Min.X - Margin;
		}
		else
		{
			RoomLeft = PanelBox.Max.X + Margin;
		}
	}
	const double FinalWidth = FMath::Min(Natural, RoomRight - RoomLeft);
	if (FinalWidth < Padding * 3.0)
	{
		return;
	}
	const double Center = (RoomLeft + RoomRight) * 0.5;
	const FBox2D Box(FVector2D(Center - FinalWidth * 0.5, Top), FVector2D(Center + FinalWidth * 0.5, Top + Height));
	const float Alpha = static_cast<float>(FMath::Clamp(Remaining / 0.25, 0.0, 1.0));
	Painter.Fill(Box, Ink(0.94f * Alpha));
	Painter.Frame(Box, Paper(0.14f * Alpha), Unit);
	Painter.Fill(FBox2D(Box.Min, FVector2D(Box.Min.X + 4.0 * Unit, Box.Max.Y)), bToastError ? Red(Alpha) : Gold(Alpha));
	Painter.Text(ToastText, FBox2D(Box.Min + FVector2D(Padding - 1.0, 0.0), Box.Max - FVector2D(Padding - 1.0, 0.0)), Font, Paper(Alpha), EAlign::Center);
}

void AStarHUD::PaintShortcuts()
{
	TArray<TPair<FString, FString>> Entries;
	for (const FCommandInfo& Info : AllCommands())
	{
		Entries.Emplace(FString(Info.KeyLabel), FString(Info.Label));
	}
	Entries.Emplace(FString(TEXT("Drag")), FString(TEXT("Orbit the preview, or move a point")));
	Entries.Emplace(FString(TEXT("Scroll")), FString(TEXT("Zoom, or fine-tune a slider")));
	Entries.Emplace(FString(TEXT("Arrows")), FString(TEXT("Orbit and zoom, or nudge a point")));
	Entries.Emplace(FString(TEXT("Shift")), FString(TEXT("Hold with arrows to nudge 10x")));

	const FPainter Painter{*Canvas};
	Painter.Fill(FBox2D(FVector2D::ZeroVector, ScreenSize), Ink(0.72f));

	const double SheetWidth = 760.0;
	const double RowHeight = 27.0;
	const double ListTop = 72.0;
	const int32 PerColumn = (Entries.Num() + 1) / 2;
	const FVector2D Units(SheetWidth, ListTop + PerColumn * RowHeight + 24.0);
	const double Unit = FMath::Min3(UiScale, ScreenSize.X * 0.94 / Units.X, ScreenSize.Y * 0.94 / Units.Y);
	const FVector2D Origin = (ScreenSize - Units * Unit) * 0.5;
	const auto Place = [&](double Left, double Top, double Right, double Bottom)
	{
		return FBox2D(Origin + FVector2D(Left, Top) * Unit, Origin + FVector2D(Right, Bottom) * Unit);
	};

	const FBox2D Sheet = Place(0.0, 0.0, Units.X, Units.Y);
	Painter.Fill(Sheet, Ink());
	Painter.Frame(Sheet, Paper(0.16f), Unit);
	Painter.Fill(Place(0.0, 0.0, Units.X, 2.0), Gold());
	Painter.Text(TEXT("Shortcuts"), Place(28.0, 16.0, 400.0, 56.0), MakeFont(22.0 * Unit, true), Paper());
	Painter.Text(TEXT("K, Esc or click to close"), Place(400.0, 16.0, Units.X - 28.0, 56.0), MakeFont(13.0 * Unit), Muted(), EAlign::Right);

	const FSlateFontInfo KeyFont = MakeFont(13.0 * Unit, true);
	const FSlateFontInfo LabelFont = MakeFont(14.0 * Unit);
	for (int32 Index = 0; Index < Entries.Num(); ++Index)
	{
		const double X = Index < PerColumn ? 28.0 : 394.0;
		const double RowY = ListTop + (Index % PerColumn) * RowHeight;
		Painter.Text(Entries[Index].Key, Place(X, RowY, X + 62.0, RowY + RowHeight), KeyFont, Gold());
		Painter.Text(Entries[Index].Value, Place(X + 66.0, RowY, X + 338.0, RowY + RowHeight), LabelFont, Paper());
	}
}

void AStarHUD::Notify(const FString& Message, bool bError, bool bShowWhenHidden)
{
	if (bError)
	{
		UE_LOG(LogStarHUD, Warning, TEXT("%s"), *Message);
	}
	else
	{
		UE_LOG(LogStarHUD, Display, TEXT("%s"), *Message);
	}
	ToastText = Message;
	bToastError = bError;
	bToastWhenHidden = bShowWhenHidden;
	ToastEnds = Now() + (bError ? 7.0 : bShowWhenHidden ? 2.5 : 4.0);
}

double AStarHUD::Now() const
{
	return FPlatformTime::Seconds();
}
