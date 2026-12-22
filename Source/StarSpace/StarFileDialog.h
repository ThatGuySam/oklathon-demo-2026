#pragma once

#include "CoreMinimal.h"

// Native open panel. The engine's DesktopPlatform module is a developer tool: it has no Shipping
// build and Epic's license keeps it out of public downloads.
namespace StarFileDialog
{
	// Blocks until the panel closes. Extensions have no dot. Returns false when cancelled.
	bool Open(const FString& Title, const FString& Directory, const TArray<FString>& Extensions, FString& OutPath);
}
