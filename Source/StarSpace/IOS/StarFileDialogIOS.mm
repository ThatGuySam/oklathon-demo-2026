#include "StarFileDialog.h"

namespace StarFileDialog
{
	// Placeholder until UIDocumentPickerViewController is used here.
	void Open(const FString&, const FString&, const TArray<FString>&,
		TUniqueFunction<void(const FString& Path, const FString& Error)> Done)
	{
		Done(FString(), TEXT("This iPad version has no file picker yet."));
	}
}
