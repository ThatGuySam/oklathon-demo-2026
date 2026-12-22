using UnrealBuildTool;

public class StarSpace : ModuleRules
{
	public StarSpace(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		bUseUnity = false;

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
	}
}
