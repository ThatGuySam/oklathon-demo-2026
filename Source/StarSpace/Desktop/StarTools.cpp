#include "StarTools.h"

#include "StarProcess.h"

#include "HAL/PlatformProcess.h"
#include "Misc/Paths.h"

std::string StarTool(const char* Name)
{
	const FString File = FString(UTF8_TO_TCHAR(Name)) + (PLATFORM_WINDOWS ? TEXT(".exe") : TEXT(""));
#if PLATFORM_MAC
	// The packaged app keeps its programs in Contents/Helpers, and its project folder is Contents/UE/StarSpace.
	const FString Packaged = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir() / TEXT("../../Helpers") / File);
	if (FPaths::FileExists(Packaged))
	{
		return TCHAR_TO_UTF8(*Packaged);
	}
#endif
	const FString Bundled = FPaths::ProjectDir() / TEXT("Binaries/ThirdParty/FFmpeg") / FPlatformProcess::GetBinariesSubdirectory() / File;
	return TCHAR_TO_UTF8(*FPaths::ConvertRelativePathToFull(Bundled));
}

std::string StarToolsProblem()
{
	for (const char* Name : {"ffmpeg", "ffprobe"})
	{
		StarProcess Program;
		// Pipe::Input sends what the program prints to /dev/null.
		if (!Program.Start(StarTool(Name), {"-version"}, StarProcess::Pipe::Input) || Program.Finish(5.0) != 0)
		{
			return "This copy of StarSpace is incomplete. Download it again.";
		}
	}
	return std::string();
}
