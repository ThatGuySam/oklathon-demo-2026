using UnrealBuildTool;

public class StarSpace : ModuleRules
{
	public StarSpace(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		bUseUnity = false;
		// Files in platform folders include the headers beside this file.
		PrivateIncludePaths.Add(ModuleDirectory);

		PublicDependencyModuleNames.AddRange(new string[]
		{
			"Core",
			"CoreUObject",
			"Engine",
			"InputCore"
		});

		PrivateDependencyModuleNames.AddRange(new string[]
		{
			"Slate",
			"SlateCore",
			"ApplicationCore",
			"RenderCore",
			"RHI",
			"ImageWrapper",
			"ImageCore",
			"ProceduralMeshComponent",
			"MovieSceneCapture"
		});

		if (Target.Platform == UnrealTargetPlatform.Mac)
		{
			PublicFrameworks.AddRange(new string[]
			{
				"AppKit",
				"AVFoundation",
				"CoreVideo",
				"CoreMedia",
				"Foundation",
				"UniformTypeIdentifiers"
			});
		}
		else if (Target.Platform == UnrealTargetPlatform.IOS)
		{
			PublicFrameworks.AddRange(new string[]
			{
				"AVFoundation",
				"CoreVideo",
				"CoreMedia",
				"Foundation"
			});
		}
		else if (Target.IsInPlatformGroup(UnrealPlatformGroup.Linux))
		{
			// The file picker. The engine already links this library, but keeps its headers to itself.
			AddEngineThirdPartyPrivateStaticDependencies(Target, "SDL3");
		}
	}
}
