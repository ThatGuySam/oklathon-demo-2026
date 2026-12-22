#include "StarBuilding.h"

#include "GameFramework/Actor.h"
#include "Materials/MaterialInterface.h"
#include "ProceduralMeshComponent.h"

// Reconstructed from the supplied south entrance and street views. Dimensions in cm
// are photographic estimates, not survey coordinates or projector calibration data.
namespace StarBuilding
{
namespace
{
constexpr int32 FrontBays = 23;
constexpr int32 SideBays = 13;
constexpr double Width = 3000;
constexpr double Depth = 1640;
constexpr double Height = 900;
constexpr double Split = .68;
using V = FVector;
using C = FLinearColor;
using UV = FVector2D;

C Gray(float Value) { return C(Value, Value, Value); }

// Each batch is uploaded once. All shading is baked into linear vertex colors so
// changing the show texture never requires rebuilding geometry or lighting.
struct FBatch
{
    TArray<V> Points;
    TArray<int32> Indices;
    TArray<UV> Coordinates;
    TArray<C> Colors;

    void Face(V A,V B,V D,V E,C Ca,C Cb,C Cd,C Ce,
              UV Ta=UV(0,1),UV Tb=UV(1,1),UV Td=UV(1,0),UV Te=UV(0,0))
    {
        const int32 I = Points.Num();
        Points.Append({A,B,D,E});
        Indices.Append({I,I+1,I+2,I,I+2,I+3});
        Coordinates.Append({Ta,Tb,Td,Te});
        Colors.Append({Ca,Cb,Cd,Ce});
    }
    void Flat(V A,V B,V D,V E,C Color)
    {
        Face(A,B,D,E,Color,Color,Color,Color);
    }
    void Block(V Min,V Max,C Color)
    {
        const V A=Min, B(Min.X,Max.Y,Min.Z), D(Max.X,Max.Y,Min.Z), E(Max.X,Min.Y,Min.Z);
        const V H(0,0,Max.Z-Min.Z);
        Flat(A,B,B+H,A+H,Color);
        Flat(B,D,D+H,B+H,Color*.58f);
        Flat(D,E,E+H,D+H,Color*.65f);
        Flat(E,A,A+H,E+H,Color*.48f);
        Flat(A+H,B+H,D+H,E+H,Color*1.45f);
        Flat(E,D,B,A,Color*.32f);
    }
    void Submit(UProceduralMeshComponent* Mesh,int32 Section,UMaterialInterface* Material)
    {
        Mesh->CreateMeshSection_LinearColor(Section,Points,Indices,TArray<V>(),Coordinates,Colors,
                                            TArray<FProcMeshTangent>(),false,false);
        Mesh->SetMaterial(Section,Material);
    }
};

struct FSite
{
    FBatch Shell;
    FBatch Light;
    FRandomStream Random{461141};

    // Local facade coordinates: horizontal, outward, height. Carry one UV field
    // across the wall, the perpendicular returns of each fin, and the next wall.
    void Elevation(bool bSide)
    {
        const int32 Count=bSide ? SideBays : FrontBays;
        const double Length=bSide ? Depth : Width;
        const double Pitch=Length/Count;
        auto P=[bSide](double U,double O,double Z)
        {
            return bSide ? V(U,Width/2+O,Z) : V(-O,U-Width/2,Z);
        };
        auto T=[=](const V& Vtx)
        {
            const double S=bSide ? Split+(1-Split)*Vtx.X/Depth : Split*(Vtx.Y/Width+.5);
            return UV(FMath::Clamp(S,.001,.999), FMath::Clamp(1-Vtx.Z/Height,.001,.999));
        };
        auto Lit=[&](V A,V B,V D,V E,float Bottom,float Top)
        {
            const float Gain=bSide ? .67f : .99f;
            const C L=Gray(Bottom*Gain), H=Gray(Top*Gain);
            Light.Face(A,B,D,E,L,L,H,H,T(A),T(B),T(D),T(E));
        };
        auto Solid=[&](double L,double R,double Back,double Front,double Base,double Cap,C Tone)
        {
            const V A=P(L,Back,Base),B=P(R,Front,Cap);
            Shell.Block(A.ComponentMin(B),A.ComponentMax(B),Tone);
        };
        const C Trim(.021f,.027f,.035f), Shadow(.004f,.008f,.016f);
        for (int32 I=0; I<Count; ++I)
        {
            const double L=I*Pitch, R=L+Pitch, Center=(L+R)*.5;
            const float Gain=Random.FRandRange(.89f,1.f);
            const bool bWide=bSide ? (I==0) : (I==0||I==7||I==13||I==17||I==21);
            const bool bUpper=bSide ? (I==0||I==3||I==5||I==7||I==9||I==11)
                                    : (bWide||I==3||I==5);
            const bool bDoor=!bSide && I==11;
            const bool bLower=bDoor || (bSide ? bUpper : (I==0||I==2||I==4||I==6||I==8||I==13||I==17||I==21));
            const double Half=(bDoor ? 47 : bWide ? 43 : 22);
            auto Panel=[&](double A,double B,double Bottom,double Top)
            {
                // Soft self-shadow from the roof and a dark joint next to each rib.
                const double Edges[]={A,A+(B-A)*.11,B-(B-A)*.10,B};
                const float Weights[]={.53f,1.f,1.f,.76f};
                const double Levels[]={Bottom,Bottom+.16*(Top-Bottom),Top-.21*(Top-Bottom),Top};
                auto Intensity=[&](int32 X,int32 Y)
                {
                    const float Z=static_cast<float>(Levels[Y]);
                    const float Falloff=FMath::Clamp((900.f-Z)/205.f,.25f,1.f)*FMath::Clamp(.68f+Z/450.f,.68f,1.f);
                    return Gray(Weights[X]*Falloff*Gain*(bSide ? .68f : 1.f));
                };
                for(int32 X=0;X<3;++X)
                for(int32 Y=0;Y<3;++Y)
                {
                    const V A0=P(Edges[X],0,Levels[Y]), B0=P(Edges[X+1],0,Levels[Y]);
                    const V A1=P(Edges[X],0,Levels[Y+1]), B1=P(Edges[X+1],0,Levels[Y+1]);
                    Light.Face(A0,B0,B1,A1,Intensity(X,Y),Intensity(X+1,Y),Intensity(X+1,Y+1),
                               Intensity(X,Y+1),T(A0),T(B0),T(B1),T(A1));
                }
            };
            auto Storey=[&](double Floor,double Ceiling,double Base,double Top,bool bGlass,bool bEntry)
            {
                if(!bGlass)
                {
                    Panel(L,R,Floor,Ceiling);
                    return;
                }
                const double A=Center-Half, B=Center+Half;
                Panel(L,A,Floor,Ceiling);
                Panel(B,R,Floor,Ceiling);
                if (Base>Floor) Panel(A,B,Floor,Base);
                Panel(A,B,Top,Ceiling);
                Solid(A,B,-23,-19,Base,Top,Shadow);
                Solid(A,A+4,-21,1,Base,Top,Trim);
                Solid(B-4,B,-21,1,Base,Top,Trim);
                Solid(A,B,-21,2,Base,Base+5,Trim);
                Solid(A,B,-21,1,Top-5,Top,Trim);
                const bool bOffice=!bEntry && Base<100 && (I==17||I==2);
                const C Low=bOffice ? C(.21f,.13f,.054f) : C(.005f,.014f,.025f);
                const C High=bOffice ? C(.51f,.36f,.18f) : C(.03f,.063f,.108f);
                Shell.Face(P(A+4,-18,Base+5),P(B-4,-18,Base+5),P(B-4,-18,Top-5),P(A+4,-18,Top-5),
                           Low,Low*.7f,High*.7f,High);
                for(double Z=Top-10; Z>Base+(Top-Base)*.59; Z+=-5.5)
                {
                    Shell.Flat(P(A+4,-17,Z),P(B-4,-17,Z),P(B-4,-17,Z+1.3),P(A+4,-17,Z+1.3),High*.39f);
                }
                if(bEntry)
                {
                    Solid(A,B,-18,-13,Top-48,Top-43,Trim);
                    Solid(A+10,A+13,-15,-5,98,146,Gray(.31f));
                    Solid(A+22,B-22,-15,-13,124,138,Gray(.45f));
                }
            };
            Storey(0,410,bDoor ? 0 : 54,bDoor ? 329 : 304,bLower,bDoor);
            Storey(410,Height,489,759,bUpper,false);
            Solid(L,R,0,1,409,410,Trim);
            // Individual concrete outriggers cantilever over the entrance.
            if(!bSide)
            {
                Lit(P(L,0,877),P(R,0,877),P(R,164,877),P(L,164,877),.20f,.51f);
                Solid(L,R,0,165,878,900,Trim);
                Solid(Center-9,Center+9,92,111,871,876,Shadow);
                if (I%3==1) Solid(Center-6,Center+6,94,109,869,871,C(.94f,.92f,.75f));
            }
        }
        for(int32 I=0;I<=Count;++I)
        {
            const double U=I*Pitch;
            const double A=FMath::Max(0.,U-7),B=FMath::Min(Length,U+7);
            const double Offset=bSide ? 31. : 36.;
            const double Top=bSide ? 899. : 877.;
            Lit(P(A,Offset,0),P(B,Offset,0),P(B,Offset,Top),P(A,Offset,Top),1.f,.92f);
            Lit(P(B,Offset,0),P(B,0,0),P(B,0,Top),P(B,Offset,Top),.55f,.29f);
            Lit(P(A,0,0),P(A,Offset,0),P(A,Offset,Top),P(A,0,Top),.24f,.15f);
            if(!bSide)
            {
                Solid(A,B,34,164,814,877,Trim);
                Lit(P(A,165,814),P(B,165,814),P(B,165,877),P(A,165,877),.88f,.75f);
                Lit(P(B+.1,164,814),P(B+.1,34,814),P(B+.1,34,877),P(B+.1,164,877),.43f,.37f);
            }
        }
        Solid(0,Length,-5,38,897,906,Trim);
        if(bSide)
        {
            for(int32 I : {3,9})
            {
                const double U=(I+.5)*Pitch;
                Solid(U-14,U+14,0,26,777,797,Trim);
                Solid(U-12,U+12,13,25,775,778,C(.75f,.88f,1.f));
            }
        }
    }

    void Emblem()
    {
        const C Metal(.42f,.49f,.53f), Ink(.008f,.012f,.02f);
        auto Disk=[&](double X,double Radius,C Color)
        {
            const V Center(X,0,413);
            for(int32 I=0;I<48;++I)
            {
                auto Edge=[=](double Angle){return Center+V(0,Radius*FMath::Cos(Angle),Radius*FMath::Sin(Angle));};
                const double A=I*UE_DOUBLE_PI/24;
                Shell.Flat(Center,Edge(A),Edge(A+UE_DOUBLE_PI/48),Edge(A+UE_DOUBLE_PI/24),Color);
            }
        };
        for(int32 I=0;I<3;++I)
            Shell.Block(V(-41,-92+I*8,425-I*16),V(-37,92-I*8,437-I*16),Ink);
        Disk(-45,64,Ink);
        Disk(-46,60,Metal);
        Disk(-47,54,Ink);
        Disk(-48,51,Metal);
        for(int32 I=0;I<5;++I)
        {
            auto Tip=[](double Angle,double Radius){return V(-49,Radius*FMath::Sin(Angle),413+Radius*FMath::Cos(Angle));};
            const double A=I*UE_DOUBLE_PI*.4;
            Shell.Flat(V(-49,0,413),Tip(A-.628,18),Tip(A,45),Tip(A+.628,18),Ink);
        }
        // Seven-segment numerals on the winged badge.
        for(int32 N=0;N<2;++N)
        {
            const int32 Y=N*11-10;
            const int32 Mask=N ? 0x7D : 0x66;
            const int32 Lines[7][4]={{0,7,8,9},{6,0,8,8},{6,-8,8,0},{0,-9,8,-7},{0,-8,2,0},{0,0,2,8},{0,-1,8,1}};
            for(int32 I=0;I<7;++I)
            {
                const auto& S=Lines[I];
                if(Mask&(1<<I)) Shell.Block(V(-51,Y+S[0],413+S[1]),V(-50,Y+S[2],413+S[3]),Metal);
            }
        }
    }

    void Atmosphere()
    {
        auto Sky=[](int32 I,int32 J)
        {
            const double A=I*UE_DOUBLE_PI/64;
            const double H=(J-5)*UE_DOUBLE_PI/80;
            return V(FMath::Cos(A)*FMath::Cos(H),FMath::Sin(A)*FMath::Cos(H),FMath::Sin(H))*41000;
        };
        auto Dusk=[](V P)
        {
            const float Horizon=FMath::Clamp(1.f-static_cast<float>(P.Z/20500.),0.f,1.f);
            const float Amber=FMath::Clamp(static_cast<float>(-P.Y/41000.),0.f,1.f);
            const float Cloud=FMath::PerlinNoise3D(V(P.X,P.Y,P.Z*4.)*.00019)*.18f;
            return C(.008f,.012f,.031f)+(C(.058f,.105f,.175f)+C(.34f,.09f,.027f)*Amber)
                                          *(Horizon*Horizon*(1.f+Cloud));
        };
        for(int32 I=0;I<128;++I)
        for(int32 J=0;J<45;++J)
        {
            const V A=Sky(I,J),B=Sky(I+1,J),D=Sky(I+1,J+1),E=Sky(I,J+1);
            Shell.Face(A,B,D,E,Dusk(A),Dusk(B),Dusk(D),Dusk(E));
        }
        for(int32 I=0;I<145;++I)
        {
            const double Angle=I*UE_DOUBLE_PI/72;
            const V P=V(FMath::Cos(Angle),FMath::Sin(Angle),0)*Random.FRandRange(9800,14100);
            const double H=Random.FRandRange(330,950);
            Shell.Block(P-V(340,340,10),P+V(340,340,H),C(.017f,.023f,.037f));
            Shell.Block(P+V(-95,-90,H),P+V(125,105,H+65),Gray(.015f));
        }
    }

    void Parking()
    {
        Shell.Block(V(-21000,-21000,-44),V(21000,21000,-18),C(.022f,.026f,.038f));
        auto Tone=[](int32 X,int32 Y)
        {
            const float Spill=FMath::Exp(-FMath::Abs(X)/325.f)*FMath::Clamp((1760-FMath::Abs(Y))*.004f,0.f,1.f);
            const float Lamp=FMath::Max(0.f,1.f-FMath::Abs(Y+1500)*.00046f);
            return C(.027f,.027f,.032f)+C(.021f,.068f,.104f)*Spill+C(.074f,.032f,.014f)*Lamp;
        };
        for(int32 X=-4200;X<3180;X+=60)
        for(int32 Y=-4200;Y<4200;Y+=60)
        {
            const float Grain=Random.FRandRange(.89f,1.06f);
            Shell.Face(V(X,Y,-16),V(X,Y+60,-16),V(X+60,Y+60,-16),V(X+60,Y,-16),
                       Tone(X,Y)*Grain,Tone(X,Y+60)*Grain,Tone(X+60,Y+60)*Grain,Tone(X+60,Y)*Grain);
        }
        for(int32 I=-8;I<8;++I)
            Shell.Block(V(-218,I*205,-17),V(2,I*205+204,0),Tone(-10,I*205)*Random.FRandRange(.80f,1.13f));
        Shell.Block(V(0,-1700,-17),V(1850,1720,0),Tone(-64,430));
        for(int32 I=-9;I<=9;++I)
        {
            const double Y=I*282;
            Shell.Block(V(-880,Y,-16),V(-275,Y+6,-15),Gray(.153f));
            if(I>=-5 && I<=5 && I!=0)
                Shell.Block(V(-289,Y+52,-16),V(-265,Y+229,-2),Gray(.105f));
        }
        for(int32 I : {-5,-3,1,4,5})
        {
            const double Y=I*260;
            Shell.Block(V(-188,Y,-2),V(-184,Y+4,159),Gray(.012f));
            Shell.Block(V(-190,Y-15,122),V(-188,Y+19,165),Gray(.21f));
            Shell.Block(V(-191,Y-11,126),V(-190,Y+15,140),C(.02f,.065f,.12f));
        }
        for(int32 I : {-1,1})
        {
            Shell.Block(V(-206,I*174-48,0),V(-112,I*174+47,72),C(.147f,.049f,.018f));
        }
        for(int32 Y : {-1435,-865,-420,820,1350})
        {
            const V Root(-89,Y,0);
            Shell.Block(Root-V(4,4,0),Root+V(4,4,120),Gray(.013f));
            for(int32 J=0;J<300;++J)
            {
                const double Z=Random.FRandRange(23,261);
                const double Radius=(270-Z)*Random.FRandRange(.075f,.24f);
                const double Angle=Random.FRandRange(0,6.284f);
                const V Dir(FMath::Cos(Angle),FMath::Sin(Angle),0);
                const V Across(-Dir.Y*10,Dir.X*10,0);
                const V P=Root+V(0,0,Z);
                const C Leaf=C(.012f,.037f,.026f)*Random.FRandRange(.32f,1.09f);
                Shell.Face(P-Across,P+Across,P+Dir*Radius+Across+V(0,0,15),P+Dir*Radius+V(0,0,29),
                           Leaf*.2f,Leaf*.3f,Leaf,Leaf*1.4f);
            }
        }
    }
};
}

void Build(AActor* Owner, UMaterialInterface* Projection, UMaterialInterface* Surroundings)
{
    if(!Owner || !Projection || !Surroundings) return;
    auto* Mesh=NewObject<UProceduralMeshComponent>(Owner);
    Owner->AddInstanceComponent(Mesh);
    if(Owner->GetRootComponent()) Mesh->SetupAttachment(Owner->GetRootComponent());
    else Owner->SetRootComponent(Mesh);
    Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Mesh->SetCastShadow(false);
    Mesh->RegisterComponent();
    Mesh->SetWorldTransform(FTransform::Identity);

    FSite Site;
    Site.Elevation(false);
    Site.Elevation(true);
    Site.Shell.Block(V(30,-1499,0),V(Depth,1499,896),C(.021f,.024f,.034f));
    Site.Emblem();
    Site.Atmosphere();
    Site.Parking();
    Site.Light.Submit(Mesh,0,Projection);
    Site.Shell.Submit(Mesh,1,Surroundings);
}

void View(float YawDegrees,float DistanceScale,FVector& Location,FRotator& Rotation)
{
    const double Angle=FMath::DegreesToRadians(40.0+YawDegrees);
    const double Radius=3400.*FMath::Clamp(DistanceScale,.62f,2.2f);
    Location=V(800-Radius*FMath::Cos(Angle),Radius*FMath::Sin(Angle),230);
    Rotation=(V(800,0,546)-Location).Rotation();
}
}
