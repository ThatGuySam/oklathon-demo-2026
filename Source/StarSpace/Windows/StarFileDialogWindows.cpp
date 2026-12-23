#include "StarFileDialog.h"

#include "CoreGlobals.h"
#include "Framework/Application/SlateApplication.h"
#include "Logging/LogMacros.h"
#include "Microsoft/COMPointer.h"
#include "Misc/Paths.h"
#include "Templates/UnrealTemplate.h"

// The Windows headers only fit between Unreal's own wrappers.
#include "Windows/AllowWindowsPlatformTypes.h"
#include <shobjidl.h>
#include "Windows/HideWindowsPlatformTypes.h"

DEFINE_LOG_CATEGORY_STATIC(LogStarFileDialog, Log, All);

namespace
{
	/** Blocks until the picker closes. Leaves OutPath empty when the person cancelled. */
	HRESULT ShowPicker(HWND Owner, const FString& Title, const FString& Directory, const FString& Pattern, FString& OutPath)
	{
		TComPtr<IFileOpenDialog> Dialog;
		HRESULT Result = ::CoCreateInstance(__uuidof(FileOpenDialog), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&Dialog));
		if (FAILED(Result))
		{
			return Result;
		}

		FILEOPENDIALOGOPTIONS Options = 0;
		Dialog->GetOptions(&Options);
		// FFmpeg needs a real file, and a changed working folder would lock that folder's drive.
		Dialog->SetOptions(Options | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR);
		Dialog->SetTitle(*Title);
		const COMDLG_FILTERSPEC Filters[] = {{L"Supported files", *Pattern}, {L"All files", L"*.*"}};
		Dialog->SetFileTypes(UE_ARRAY_COUNT(Filters), Filters);

		FString Start = FPaths::ConvertRelativePathToFull(Directory).Replace(TEXT("/"), TEXT("\\"));
		if (Start.EndsWith(TEXT(":")))
		{
			Start += TEXT("\\"); // "E:" alone is not the top folder of the drive
		}
		// This fails when the folder is gone, such as on a removed USB drive. Windows then picks the folder.
		TComPtr<IShellItem> Folder;
		if (SUCCEEDED(::SHCreateItemFromParsingName(*Start, nullptr, IID_PPV_ARGS(&Folder))))
		{
			Dialog->SetFolder(Folder);
		}

		Result = Dialog->Show(Owner);
		if (FAILED(Result))
		{
			return Result == HRESULT_FROM_WIN32(ERROR_CANCELLED) ? S_OK : Result;
		}
		TComPtr<IShellItem> Item;
		Result = Dialog->GetResult(&Item);
		PWSTR Name = nullptr; // no length limit, unlike the older pickers
		if (SUCCEEDED(Result))
		{
			Result = Item->GetDisplayName(SIGDN_FILESYSPATH, &Name);
		}
		if (SUCCEEDED(Result))
		{
			OutPath = Name;
			FPaths::NormalizeFilename(OutPath);
			::CoTaskMemFree(Name);
		}
		return Result;
	}
}

namespace StarFileDialog
{
	void Open(const FString& Title, const FString& Directory, const TArray<FString>& Extensions,
		TUniqueFunction<void(const FString& Path, const FString& Error)> Done)
	{
		FString Path;
		HRESULT Result = S_OK;
		{
			// While the picker is open, Windows also sends messages to the game window. Unreal keeps them for its next frame.
			TGuardValue<bool> KeepMessages(GPumpingMessagesOutsideOfMainLoop, true);
			// Unreal has done this for the game thread, so it only adds to a count. It fails if something else chose the
			// other mode first, and then the picker may still work.
			const bool bStarted = SUCCEEDED(::CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE));
			const void* Window = FSlateApplication::Get().FindBestParentWindowHandleForDialogs(nullptr);
			const FString Pattern = TEXT("*.") + FString::Join(Extensions, TEXT(";*."));
			Result = ShowPicker(static_cast<HWND>(const_cast<void*>(Window)), Title, Directory, Pattern, Path);
			if (bStarted)
			{
				::CoUninitialize();
			}
		}
		if (FAILED(Result))
		{
			UE_LOG(LogStarFileDialog, Warning, TEXT("The file picker failed: 0x%08x"), uint32(Result));
		}
		Done(Path, FAILED(Result) ? FString(TEXT("Windows could not open the file picker.")) : FString());
	}
}
