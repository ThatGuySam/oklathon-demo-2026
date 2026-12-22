#include "StarMaterials.h"

#include "Engine/Texture.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"
#include "UObject/UObjectGlobals.h"

DEFINE_LOG_CATEGORY_STATIC(LogStarMaterials, Log, All);

namespace StarMaterials
{
	UMaterialInterface* Create(UObject* Outer, UTexture* Texture)
	{
		const TCHAR* const Path = Texture
			? TEXT("/Game/Materials/M_StarProjection.M_StarProjection")
			: TEXT("/Game/Materials/M_StarSurroundings.M_StarSurroundings");
		UMaterialInterface* const Base = LoadObject<UMaterialInterface>(nullptr, Path);
		if (!Base)
		{
			UE_LOG(LogStarMaterials, Error, TEXT("Missing material %s. Run scripts/unreal/make-materials.sh."), Path);
			return nullptr;
		}
		if (!Texture)
		{
			return Base;
		}
		UMaterialInstanceDynamic* const Instance = UMaterialInstanceDynamic::Create(Base, Outer);
		Instance->SetTextureParameterValue(TEXT("Media"), Texture);
		return Instance;
	}
}
