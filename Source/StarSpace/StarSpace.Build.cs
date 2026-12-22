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
			"DesktopPlatform",
			"MediaAssets",
			"MediaUtils",
			"RenderCore",
			"RHI",
			"ImageWrapper",
			"ImageCore",
			"ProceduralMeshComponent",
			"MovieSceneCapture",
			"Projects"
		});

		if (Target.bBuildEditor)
		{
			PrivateDependencyModuleNames.Add("UnrealEd");
		}

		if (Target.Platform == UnrealTargetPlatform.Mac)
		{
			PublicFrameworks.AddRange(new string[]
			{
				"AVFoundation",
				"CoreVideo",
				"CoreMedia",
				"Foundation"
			});
		}
	}
}
