#include "StarMaterials.h"

#include "Engine/EngineTypes.h"
#include "Engine/Texture.h"
#include "MaterialDomain.h"
#include "Materials/Material.h"
#include "Materials/MaterialInterface.h"
#include "UObject/Package.h"
#include "UObject/UObjectGlobals.h"

#if WITH_EDITOR
#include "Materials/MaterialExpression.h"
#include "Materials/MaterialExpressionMultiply.h"
#include "Materials/MaterialExpressionTextureSample.h"
#include "Materials/MaterialExpressionVertexColor.h"
#endif

DEFINE_LOG_CATEGORY_STATIC(LogStarMaterials, Log, All);

namespace StarMaterials
{
#if WITH_EDITOR
	namespace
	{
		template <typename ExpressionType>
		ExpressionType* AddExpression(UMaterial* Graph, int32 EditorX, int32 EditorY)
		{
			ExpressionType* Expression = NewObject<ExpressionType>(Graph, NAME_None, RF_Transient);
			Expression->Material = Graph;
			Expression->MaterialExpressionEditorX = EditorX;
			Expression->MaterialExpressionEditorY = EditorY;
			Graph->GetExpressionCollection().AddExpression(Expression);
			return Expression;
		}
	}
#endif

	UMaterialInterface* Create(UObject* Outer, UTexture* Texture)
	{
#if WITH_EDITOR
		check(IsInGameThread());
		UObject* const Owner = Outer ? Outer : static_cast<UObject*>(GetTransientPackage());

		// Class default objects are built during module load, before shader compilation is ready.
		if (!ensureMsgf(!Owner->IsTemplate(), TEXT("Call StarMaterials::Create from BeginPlay, not a constructor.")))
		{
			return nullptr;
		}

		const FName BaseName = Texture ? FName(TEXT("StarProjectionMaterial")) : FName(TEXT("StarSurroundingsMaterial"));
		const FName UniqueName = MakeUniqueObjectName(Owner, UMaterial::StaticClass(), BaseName);

		UMaterial* Graph = NewObject<UMaterial>(Owner, UniqueName, RF_Transient);
		Graph->PreEditChange(nullptr);

		Graph->MaterialDomain = MD_Surface;
		Graph->BlendMode = BLEND_Opaque;
		Graph->SetShadingModel(MSM_Unlit);
		Graph->TwoSided = true;

		// Output 0 of both VertexColor and TextureSample is the RGB channel set.
		UMaterialExpressionVertexColor* Colors = AddExpression<UMaterialExpressionVertexColor>(Graph, -500, 200);
		UMaterialExpression* EmissiveSource = Colors;

		if (Texture)
		{
			UMaterialExpressionTextureSample* Sample = AddExpression<UMaterialExpressionTextureSample>(Graph, -500, -100);
			Sample->Texture = Texture;
			Sample->SamplerSource = SSM_Clamp_WorldGroupSettings;
			Sample->AutoSetSampleType();

			UMaterialExpressionMultiply* Product = AddExpression<UMaterialExpressionMultiply>(Graph, -200, 0);
			Product->A.Connect(0, Sample);
			Product->B.Connect(0, Colors);
			EmissiveSource = Product;
		}

		Graph->GetEditorOnlyData()->EmissiveColor.Connect(0, EmissiveSource);

		// Triggers translation and shader compilation for the running platform.
		Graph->PostEditChange();
		return Graph;
#else
		(void)Outer;
		(void)Texture;
		UE_LOG(LogStarMaterials, Error, TEXT("StarMaterials::Create requires an editor build (run UnrealEditor -game)."));
		return nullptr;
#endif
	}
}
