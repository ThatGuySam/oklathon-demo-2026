# Oklathon Demo 2026

- `Tease:` Oklathon Demo 2026
- `Lede:` Rehearse media on a 3D building and align a live projector.
- `Why it matters:` The operator needs a clean output and a manual fallback at the venue.
- `Go deeper:` [Setup guide](README.md).

## Status

Native Unreal Engine 5.9 development on macOS. The venue model is an approximation based on supplied photos. Treat all optical results as unverified until measured on site.

## User and problem

An operator wants to audition local video and logos against StarSpace46, align a projector to a surface and save clean recordings from either view.

## Current scope

One projector, one selected camera and one planar four-point transform. The 3D rehearsal simulates wraparound media. It does not predict projector brightness, throw, self-shadowing or occlusion. A real corner needs separate calibration per plane. Audience motion games remain a future experiment.

## Success proof

Launch into the venue view, move the viewpoint, change the media, load a transparent logo and record. Switch to output, edit four corners and record again. Confirm both files decode without operator overlays. Test automatic calibration on a real surface and check a restart restores alignment.

## Architecture contract

The StarSpace editor target runs as a game using the engine Entry map. Runtime geometry and materials avoid an asset import step. A shared render target feeds a procedural mesh or a flat output. Generated state and MP4 recordings live in Saved. Back up important exports separately before clearing local data. No remote service runs.

## Source-of-truth map

Read README.md for onboarding, AGENTS.md for contribution rules and docs/research for evidence. Record decisions in docs/decisions. This contract owns operational status.

## Commands and effects

| Command | Effect | Proof |
|---|---|---|
| `bash scripts/verify.sh` | Verify the local starter | Exit zero |
| `bun test tests/git-policy.test.ts` | Run one test file in temporary repositories | Passing tests |
| `git diff --check && git diff --cached --check` | Check changed files only | Exit zero |
| `prek install && sh scripts/hooks/install-git-policy` | Install local Git hooks | Installed hook paths |
| `xcrun metal --version` | Check the Mac shader compiler | Compiler version |
| `./Launch.command --check` | Inspect local prerequisites | Ready message |
| `./Launch.command --build` | Compile StarSpaceEditor locally | Successful build |
| `./Launch.command -StarSmoke` | Run the viewport test and write captures locally | Passed message, then inspect Saved/StarSmoke and Saved/Movies |
| `./Launch.command` | Build and run the studio locally | The venue appears |

## Local runtime

Run `./Launch.command` from this checkout. StarSpace opens no port. The engine's MCP server is off in `Config/DefaultEditorPerProjectUserSettings.ini` and needs `-ModelContextProtocolStartServer`. Unreal starts its own local shader cache and trace helpers. Press Command-Q to stop. Check `Saved/Logs/StarSpace.log` for runtime diagnostics. Use `./Launch.command --editor` to open Unreal Editor and press Play.

## Environments and publication

The private GitHub main branch runs Guardrails on push. There is no deployment target. Commit and push only with explicit authority.

## Sensitive-data boundary

Keep footage, identifiers, credentials and tracking data out of Git. Camera calibration processes frames locally. Record only the intended public-facing view. Test with synthetic content. The included Pelagic artwork was generated for this project on 2026-12-21.

## Active profiles

None. See .starter/project.json.

## Handoff

See [the plan and verification notes](docs/plans/2026-12-21-starspace.md). Check Git status, history and remote main for delivery state.
