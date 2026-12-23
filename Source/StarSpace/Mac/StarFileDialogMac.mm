#include "StarFileDialog.h"

// Must come first: it keeps CarbonCore's FVector from colliding with Unreal's.
#include "Mac/MacSystemIncludes.h"

#include "Mac/CocoaThread.h"

#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

namespace StarFileDialog
{
	void Open(const FString& Title, const FString& Directory, const TArray<FString>& Extensions,
		TUniqueFunction<void(const FString& Path, const FString& Error)> Done)
	{
		// Unreal's game thread is not the Cocoa main thread, and AppKit only works there.
		__block FString Chosen;
		MainThreadCall(^{
			@autoreleasepool
			{
				NSMutableArray<UTType*>* Types = [NSMutableArray array];
				for (const FString& Extension : Extensions)
				{
					if (UTType* Type = [UTType typeWithFilenameExtension:Extension.GetNSString()])
					{
						[Types addObject:Type];
					}
				}

				NSWindow* PreviousWindow = NSApp.keyWindow;
				NSOpenPanel* Panel = [NSOpenPanel openPanel];
				Panel.message = Title.GetNSString();
				Panel.directoryURL = [NSURL fileURLWithPath:Directory.GetNSString() isDirectory:YES];
				Panel.allowedContentTypes = Types;
				Panel.canChooseFiles = YES;
				Panel.canChooseDirectories = NO;
				Panel.allowsMultipleSelection = NO;
				if ([Panel runModal] == NSModalResponseOK && Panel.URL)
				{
					Chosen = FString(Panel.URL.path);
				}
				[PreviousWindow makeKeyWindow];
			}
		}, true);

		Done(Chosen, FString());
	}
}
