#pragma once

#include "CoreMinimal.h"

class AActor;
class UMaterialInterface;

namespace StarBuilding
{
    // World origin is the middle of the entrance wall. Use a 64 degree horizontal FOV.
    // Both materials should be unlit, two-sided and multiply RGB by linear vertex color.
    void Build(AActor* Owner, UMaterialInterface* Projection, UMaterialInterface* Surroundings);
    void View(float YawDegrees, float DistanceScale, FVector& Location, FRotator& Rotation);
}
