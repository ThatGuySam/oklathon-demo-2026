#pragma once

#include "CoreMinimal.h"

class UMaterialInterface;
class UObject;
class UTexture;

namespace StarMaterials
{
	// Builds a transient unlit, two-sided, opaque surface material.
	// Texture != nullptr: Emissive = Texture.RGB * VertexColor.RGB (projection).
	// Texture == nullptr: Emissive = VertexColor.RGB (surroundings).
	// Set the texture's SRGB and CompressionSettings first: the sampler type is fixed here.
	// The returned material is not rooted; the caller must hold it in a UPROPERTY.
	// Requires WITH_EDITOR (UnrealEditor -game); returns nullptr otherwise.
	// Call at runtime (BeginPlay or later), never from a UObject constructor.
	UMaterialInterface* Create(UObject* Outer, UTexture* Texture);
}
