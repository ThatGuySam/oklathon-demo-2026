#pragma once

#include "CoreMinimal.h"
#include "Templates/Function.h"

class APlayerController;

/**
 * Opt-in in-engine smoke test, enabled by -StarSmoke. Optional: -StarSmokeTimeout=<seconds>, default 300.
 * Writes screenshots and result.txt to <Project>/Saved/StarSmoke/<timestamp>/, then requests a graceful exit.
 * Game thread only. Never requests a camera action.
 */
namespace StarSmoke
{
	/**
	 * Call once at the end of AHUD::DrawHUD. Does nothing without -StarSmoke.
	 *
	 * Action is invoked synchronously with one of these names:
	 *   ResetDemo       restore demo media and default mapping
	 *   ViewHero        yaw 0, distance scale 1
	 *   ViewWide        a visibly different fixed view
	 *   EditMapping     move mapping corners to fixed values
	 *   ResetMapping    restore default mapping
	 *   RecordStart     start the recorder
	 *   CheckRecording  Check() that the recorder is recording
	 *   RecordStop      stop the recorder
	 *   CheckStopped    Check() that the recorder saved a file
	 *   RecordCancel    start the recorder and stop it at once
	 *   CheckCancelled  Check() that this ended as a cancelled recording
	 *   ShowControls    show the operator interface, which is otherwise hidden during the run
	 *   HideControls    hide it again
	 *   RecordToggle    start or stop through the operator's record command
	 *   CheckSavedMapping  save, reset and reload the corners, then Check() that they match
	 *   PlayRecording   load the newest preview recording as the show video, full frame
	 *   CheckVideo      Check() that this video is playing
	 *   ControlsProjector, ControlsCamera, ControlsShortcuts
	 *                   show that interface without starting a camera
	 */
	void Tick(APlayerController* PC, TFunctionRef<void(FName)> Action);

	/** Call from Action to assert app state. A false condition fails the run, which still continues to the end. */
	void Check(bool bCondition, const FString& What);
}
