#include "StarSmoke.h"

#include "Containers/Ticker.h"
#include "CoreGlobals.h"
#include "GameFramework/PlayerController.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformTime.h"
#include "Logging/LogMacros.h"
#include "Misc/CommandLine.h"
#include "Misc/DateTime.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "UnrealClient.h"

#if WITH_EDITOR
#include "ShaderCompiler.h"
#endif

DEFINE_LOG_CATEGORY_STATIC(LogStarSmoke, Log, All);

namespace StarSmoke
{
namespace
{
	struct FSmokeStep
	{
		const TCHAR* Action;
		double HoldSeconds;
		const TCHAR* Shot; // nullptr when the step takes no screenshot
	};

	// No screenshots while recording: the recorder may own the viewport's screenshot path.
	const FSmokeStep Steps[] = {
		{TEXT("ResetDemo"), 1.0, nullptr},
		{TEXT("ViewHero"), 3.0, TEXT("01-hero")},
		{TEXT("ViewWide"), 1.5, TEXT("02-wide")},
		{TEXT("ViewHero"), 1.0, nullptr},
		{TEXT("EditMapping"), 0.5, nullptr},
		{TEXT("CheckSavedMapping"), 1.0, TEXT("03-mapping-edited")},
		{TEXT("RecordStart"), 1.0, nullptr},
		{TEXT("CheckRecording"), 3.0, nullptr},
		{TEXT("RecordStop"), 3.0, nullptr},
		{TEXT("CheckStopped"), 0.5, nullptr},
		{TEXT("RecordCancel"), 1.0, nullptr}, // stops before the encoder is ready
		{TEXT("CheckCancelled"), 0.5, nullptr},
		{TEXT("ResetMapping"), 1.0, TEXT("04-mapping-reset")},
		{TEXT("ViewWide"), 1.0, nullptr},
		{TEXT("ShowControls"), 1.0, TEXT("05-controls-preview")},
		{TEXT("RecordToggle"), 3.0, nullptr}, // includes the operator countdown
		{TEXT("CheckRecording"), 3.0, nullptr},
		{TEXT("RecordToggle"), 3.0, nullptr},
		{TEXT("CheckStopped"), 0.5, nullptr},
		{TEXT("HideControls"), 0.5, nullptr},
		{TEXT("PlayRecording"), 3.0, nullptr}, // any control captured in the recording shows up here
		{TEXT("CheckVideo"), 0.5, TEXT("06-recording-played")},
		{TEXT("ShowControls"), 0.5, nullptr},
		{TEXT("ControlsProjector"), 1.0, TEXT("07-controls-projector")},
		{TEXT("ControlsCamera"), 1.0, TEXT("08-controls-camera")},
		{TEXT("ControlsShortcuts"), 1.0, TEXT("09-shortcuts")},
		{TEXT("HideControls"), 0.5, nullptr},
		{TEXT("ResetDemo"), 0.5, nullptr},
		{TEXT("ViewHero"), 1.0, TEXT("10-final")},
	};

	constexpr int32 StepCount = static_cast<int32>(UE_ARRAY_COUNT(Steps));
	constexpr uint64 MinHoldFrames = 10; // a long hitch must not consume the whole hold
	constexpr double ShotTimeoutSeconds = 15.0;

	enum class ESmokePhase : uint8
	{
		NotStarted,
		Enter,
		Hold,
		AwaitShot,
		Finished
	};

	struct FSmokeRun
	{
		ESmokePhase Phase = ESmokePhase::NotStarted;
		int32 StepIndex = 0;
		uint64 LastFrame = 0;
		uint64 PhaseFrame = 0;
		double PhaseTime = 0.0;
		double StartTime = 0.0;
		double Timeout = 300.0;
		FString Directory;
		FString ShotPath;
		TArray<FString> Failures;
	};

	FSmokeRun& GetRun()
	{
		static FSmokeRun Instance;
		return Instance;
	}

	bool IsEnabled()
	{
		static const bool bEnabled = FParse::Param(FCommandLine::Get(), TEXT("StarSmoke"));
		return bEnabled;
	}

	bool IsCompilingShaders()
	{
#if WITH_EDITOR
		return GShaderCompilingManager && GShaderCompilingManager->IsCompiling();
#else
		return false;
#endif
	}

	void SetPhase(FSmokeRun& State, ESmokePhase NewPhase)
	{
		State.Phase = NewPhase;
		State.PhaseTime = FPlatformTime::Seconds();
		State.PhaseFrame = GFrameCounter;
	}

	void AddFailure(FSmokeRun& State, const FString& Reason)
	{
		UE_LOG(LogStarSmoke, Error, TEXT("FAIL: %s"), *Reason);
		State.Failures.Add(Reason);
	}

	void FinishRun(FSmokeRun& State)
	{
		SetPhase(State, ESmokePhase::Finished);

		const bool bPassed = State.Failures.IsEmpty();
		const FString Verdict = bPassed ? TEXT("PASS") : TEXT("FAIL");
		const FString Report = Verdict + TEXT("\n") + FString::Join(State.Failures, TEXT("\n")) + TEXT("\n");
		const FString ReportPath = State.Directory / TEXT("result.txt");
		if (!FFileHelper::SaveStringToFile(Report, *ReportPath))
		{
			UE_LOG(LogStarSmoke, Error, TEXT("Could not write %s"), *ReportPath);
		}

		UE_LOG(LogStarSmoke, Display, TEXT("RESULT: %s, %d failure(s), %.1fs, %s"),
			*Verdict, State.Failures.Num(), FPlatformTime::Seconds() - State.StartTime, *State.Directory);
		FPlatformMisc::RequestExitWithStatus(false, bPassed ? 0 : 1);
	}

	// Runs outside DrawHUD so the run still ends if the HUD stops drawing.
	bool TickWatchdog(float)
	{
		FSmokeRun& State = GetRun();
		if (State.Phase == ESmokePhase::Finished)
		{
			return false;
		}
		if (FPlatformTime::Seconds() - State.StartTime < State.Timeout)
		{
			return true;
		}
		AddFailure(State, FString::Printf(TEXT("Timed out after %.0fs at step %d (%s)%s"),
			State.Timeout, State.StepIndex + 1, Steps[State.StepIndex].Action,
			IsCompilingShaders() ? TEXT(", shaders still compiling") : TEXT("")));
		FinishRun(State);
		return false;
	}

	void StartRun(FSmokeRun& State)
	{
		State.StartTime = FPlatformTime::Seconds();

		float TimeoutArgument = 0.0f;
		if (FParse::Value(FCommandLine::Get(), TEXT("StarSmokeTimeout="), TimeoutArgument) && TimeoutArgument > 0.0f)
		{
			State.Timeout = TimeoutArgument;
		}

		State.Directory = FPaths::ConvertRelativePathToFull(
			FPaths::ProjectSavedDir() / TEXT("StarSmoke") / FDateTime::Now().ToString(TEXT("%Y%m%d-%H%M%S")));
		if (!IFileManager::Get().MakeDirectory(*State.Directory, true))
		{
			AddFailure(State, FString::Printf(TEXT("Could not create %s"), *State.Directory));
		}

		FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateStatic(&TickWatchdog), 0.5f);
		UE_LOG(LogStarSmoke, Display, TEXT("START: timeout %.0fs, output %s"), State.Timeout, *State.Directory);
		SetPhase(State, ESmokePhase::Enter);
	}

	void AdvanceRun(FSmokeRun& State)
	{
		if (State.StepIndex + 1 == StepCount)
		{
			FinishRun(State);
			return;
		}
		++State.StepIndex;
		SetPhase(State, ESmokePhase::Enter);
	}
}

void Check(bool bCondition, const FString& What)
{
	if (!IsEnabled())
	{
		return;
	}
	if (bCondition)
	{
		UE_LOG(LogStarSmoke, Display, TEXT("OK: %s"), *What);
		return;
	}
	AddFailure(GetRun(), What);
}

void Tick(APlayerController* PC, TFunctionRef<void(FName)> Action)
{
	if (!IsEnabled() || !IsValid(PC))
	{
		return;
	}

	FSmokeRun& State = GetRun();
	if (State.Phase == ESmokePhase::Finished || State.LastFrame == GFrameCounter)
	{
		return;
	}
	State.LastFrame = GFrameCounter;

	if (State.Phase == ESmokePhase::NotStarted)
	{
		int32 Width = 0;
		int32 Height = 0;
		PC->GetViewportSize(Width, Height);
		if (Width <= 0 || Height <= 0)
		{
			return;
		}
		StartRun(State);
	}

	const FSmokeStep& Step = Steps[State.StepIndex];
	const double Elapsed = FPlatformTime::Seconds() - State.PhaseTime;

	switch (State.Phase)
	{
	case ESmokePhase::Enter:
		UE_LOG(LogStarSmoke, Display, TEXT("STEP %d/%d: %s"), State.StepIndex + 1, StepCount, Step.Action);
		Action(FName(Step.Action));
		SetPhase(State, ESmokePhase::Hold);
		break;

	case ESmokePhase::Hold:
		if (IsCompilingShaders())
		{
			SetPhase(State, ESmokePhase::Hold); // restart the hold so finished materials get drawn
			break;
		}
		if (Elapsed < Step.HoldSeconds || GFrameCounter - State.PhaseFrame < MinHoldFrames)
		{
			break;
		}
		if (!Step.Shot)
		{
			AdvanceRun(State);
			break;
		}
		State.ShotPath = State.Directory / (FString(Step.Shot) + TEXT(".png"));
		FScreenshotRequest::RequestScreenshot(State.ShotPath, false, false);
		SetPhase(State, ESmokePhase::AwaitShot);
		break;

	case ESmokePhase::AwaitShot:
		if (IFileManager::Get().FileSize(*State.ShotPath) > 0)
		{
			UE_LOG(LogStarSmoke, Display, TEXT("SHOT: %s"), *State.ShotPath);
			AdvanceRun(State);
		}
		else if (Elapsed > ShotTimeoutSeconds)
		{
			AddFailure(State, FString::Printf(TEXT("Screenshot was not written: %s"), *State.ShotPath));
			AdvanceRun(State);
		}
		break;

	case ESmokePhase::NotStarted:
	case ESmokePhase::Finished:
		break;
	}
}
}
