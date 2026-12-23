// The system's own file picker. Game thread only.
// The engine's DesktopPlatform module is a developer tool: it has no Shipping build and Epic's license
// keeps it out of public downloads.
#pragma once

#include "CoreMinimal.h"
#include "Templates/Function.h"

namespace StarFileDialog
{
	/**
	 * Done runs exactly once, on the game thread. Both texts are empty when the person cancelled.
	 * Mac and Windows call it before Open returns. Linux and iOS call it later, so Done must
	 * hold weak pointers, and the caller must not open a second picker first.
	 * Extensions have no dot.
	 */
	void Open(const FString& Title, const FString& Directory, const TArray<FString>& Extensions,
		TUniqueFunction<void(const FString& Path, const FString& Error)> Done);
}
