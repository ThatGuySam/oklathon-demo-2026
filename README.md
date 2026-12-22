# Oklathon Demo 2026

- `Tease:` Oklathon Demo 2026
- `Lede:` Use a webcam to control a projected Unreal scene.
- `Why it matters:` The demo needs to work under venue lighting and recover from tracking loss.
- `Go deeper:` [Project contract](PROJECT.md).

This repository contains the setup guide and research. The following experiment is a proposal. There is no playable scene yet.

## Mac setup

1. Check the shader compiler with `xcrun metal --version`. If Xcode reports a missing Metal toolchain, run `xcodebuild -downloadComponent MetalToolchain`.
2. Install [Epic Games Launcher](https://www.unrealengine.com/download), sign in and open **Unreal Engine → Library**.
3. Choose a stable editor release. Keep templates enabled and check the disk estimate before installing. Skip unused target platforms and debugging symbols.
4. Launch a blank Blueprint project and check that the viewport renders. Record the editor version before adding project assets.

## Research

### First experiment

Start with a single bright circle on a dark background. A visitor moves it with one hand to touch a projected target. This tests the full interaction without requiring a finished game.

1. **Test the projection with a mouse.** Place the projector square to a flat wall. Display a grid, mark its corners and make sure the circle can reach all four. See the [projection review](docs/research/projection/memo.md) before choosing a warping tool.
2. **Replace the mouse with a wrist point.** Run [hand tracking](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker) locally. Send coordinates and a tracking flag over [OSC](https://dev.epicgames.com/documentation/en-us/unreal-engine/osc-plugin-overview-for-unreal-engine) to Unreal on loopback. Keep camera frames in memory. Mirror the horizontal axis once if movement feels reversed. See the [webcam review](docs/research/webcam/memo.md).
3. **Test failure in front of the projector.** Cover the lens of the webcam. The target should stop scoring while tracking is lost. Uncover it, check recovery and confirm the operator can switch back to mouse input.
4. **Keep authoring tools out of the live demo.** Review [agent skills and integrations](docs/research/skills/memo.md) before connecting an agent to the editor. Test any write access on disposable content.

Record the editor version, projector resolution, lighting, camera placement, response delay and restart behavior. A successful local build alone cannot establish how the demo feels in the room.

## Start here

1. Read `PROJECT.md`.
2. Install the tools declared in `mise.toml`, respecting its release-age policy.
3. Run `bash scripts/verify.sh`.
4. Install the local hooks: `prek install`, then
   `sh scripts/hooks/install-git-policy` (see
   [`docs/workflows/trunk-policy.md`](docs/workflows/trunk-policy.md)).
5. Follow the hardware test in `PROJECT.md`.
6. Apply only the profiles the project actually needs.

## Project commands

The canonical command and external-effect table lives in `PROJECT.md`.

```sh
# Verify the repository baseline and active profiles.
bash scripts/verify.sh

# Inspect project readiness without changing anything.
bun scripts/project-starter.ts doctor

# Report pinned tools and actions that have newer releases (read-only).
mise outdated && pinact run --check

# List available opt-in profiles.
bun scripts/project-starter.ts profile list

# Preview GitHub settings without changing them.
bun scripts/project-starter.ts settings plan --repo OWNER/REPOSITORY
```

## Repository status language

Use precise states in handoffs:

- changed locally;
- committed locally;
- pushed to GitHub;
- deployed;
- live-verified.

These states are not interchangeable.


## Verification

`bash scripts/verify.sh` validates the starter contract, manifests, profile
definitions, Bun tests, shell syntax, and pinned GitHub Action references.
Active stack profiles add their own checks.

Repository rulesets are preferred when the owner and GitHub plan support them.
The settings plan reports an unavailable ruleset as a capability gap while
still checking least-privilege Actions permissions.

## Deployment

Deployment is intentionally undefined until the project chooses a runtime.
Document the environment, command, approval boundary, rollback, and
post-deployment verification in `PROJECT.md` before deploying.
