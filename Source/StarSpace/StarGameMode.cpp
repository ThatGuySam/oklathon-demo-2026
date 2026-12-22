#include "StarGameMode.h"

#include "StarHUD.h"

AStarGameMode::AStarGameMode()
{
	HUDClass = AStarHUD::StaticClass();
	DefaultPawnClass = nullptr;
	SpectatorClass = nullptr;

	// There is no pawn. Starting as a spectator skips RestartPlayer, which would
	// otherwise try to spawn the null pawn class and log a failure at startup.
	bStartPlayersAsSpectators = true;
}
