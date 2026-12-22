#pragma once

#include "CoreMinimal.h"

class UMaterialInterface;
class UObject;
class UTexture;

// Unlit, two-sided, opaque surface materials from Content/Materials.
// Packaged builds cannot compile a material graph, so scripts/unreal/make-materials.sh saves them as assets.
namespace StarMaterials
{
	// Texture != nullptr: Emissive = Texture.RGB * VertexColor.RGB (projection).
	// Texture == nullptr: Emissive = VertexColor.RGB (surroundings).
	// The caller must hold the result in a UPROPERTY. Returns nullptr if the asset is missing.
	UMaterialInterface* Create(UObject* Outer, UTexture* Texture);
}
