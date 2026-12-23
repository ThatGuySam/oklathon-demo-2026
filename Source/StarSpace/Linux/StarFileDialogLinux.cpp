#include "StarFileDialog.h"

#include "Async/Async.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "GenericPlatform/GenericWindow.h"
#include "Logging/LogMacros.h"
#include "Templates/UniquePtr.h"
#include "Widgets/SWindow.h"

#include <string>

THIRD_PARTY_INCLUDES_START
#include <SDL3/SDL.h>
THIRD_PARTY_INCLUDES_END

DEFINE_LOG_CATEGORY_STATIC(LogStarFileDialog, Log, All);

namespace
{
	/** SDL reads the filter until it answers. */
	struct FRequest
	{
		TUniqueFunction<void(const FString& Path, const FString& Error)> Done;
		std::string Pattern;
		SDL_DialogFileFilter Filters[2] = {};
	};

	/** SDL may call this from another thread, or before SDL_ShowFileDialogWithProperties returns. */
	void SDLCALL Answer(void* UserData, const char* const* Files, int)
	{
		FString Path;
		FString Error;
		if (!Files)
		{
			UE_LOG(LogStarFileDialog, Warning, TEXT("No file picker: %s"), UTF8_TO_TCHAR(SDL_GetError()));
			Error = TEXT("This desktop has no file picker.");
		}
		else if (Files[0])
		{
			Path = UTF8_TO_TCHAR(Files[0]);
		}
		AsyncTask(ENamedThreads::GameThread, [Request = TUniquePtr<FRequest>(static_cast<FRequest*>(UserData)), Path, Error]()
		{
			Request->Done(Path, Error);
		});
	}

	/** The picker belongs in front of this window, also when it fills the screen. */
	void* GameWindow()
	{
		const TSharedPtr<SWindow> Window = GEngine && GEngine->GameViewport ? GEngine->GameViewport->GetWindow() : nullptr;
		const TSharedPtr<FGenericWindow> Native = Window.IsValid() ? Window->GetNativeWindow() : nullptr;
		return Native.IsValid() ? Native->GetOSWindowHandle() : nullptr;
	}
}

namespace StarFileDialog
{
	void Open(const FString& Title, const FString& Directory, const TArray<FString>& Extensions,
		TUniqueFunction<void(const FString& Path, const FString& Error)> Done)
	{
		FRequest* const Request = new FRequest; // Answer deletes it
		Request->Done = MoveTemp(Done);
		for (const FString& Extension : Extensions)
		{
			// The desktop's picker compares letter case.
			for (const FString& Spelling : {Extension.ToLower(), Extension.ToUpper()})
			{
				Request->Pattern += (Request->Pattern.empty() ? "" : ";") + std::string(TCHAR_TO_UTF8(*Spelling));
			}
		}
		Request->Filters[0] = {"Supported files", Request->Pattern.c_str()};
		Request->Filters[1] = {"All files", "*"};

		const SDL_PropertiesID Options = SDL_CreateProperties();
		SDL_SetStringProperty(Options, SDL_PROP_FILE_DIALOG_TITLE_STRING, TCHAR_TO_UTF8(*Title));
		SDL_SetStringProperty(Options, SDL_PROP_FILE_DIALOG_LOCATION_STRING, TCHAR_TO_UTF8(*Directory));
		SDL_SetPointerProperty(Options, SDL_PROP_FILE_DIALOG_FILTERS_POINTER, Request->Filters);
		SDL_SetNumberProperty(Options, SDL_PROP_FILE_DIALOG_NFILTERS_NUMBER, UE_ARRAY_COUNT(Request->Filters));
		SDL_SetPointerProperty(Options, SDL_PROP_FILE_DIALOG_WINDOW_POINTER, GameWindow());
		SDL_ShowFileDialogWithProperties(SDL_FILEDIALOG_OPENFILE, &Answer, Request, Options);
		SDL_DestroyProperties(Options);
	}
}
