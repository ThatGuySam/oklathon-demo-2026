# Oklathon Demo 2026

- `Tease:` Oklathon Demo 2026
- `Lede:` Use a webcam to control a projected Unreal scene.
- `Why it matters:` The demo needs to work under venue lighting and recover from tracking loss.
- `Go deeper:` [Project contract](PROJECT.md).

The first experiment will turn a visitor’s movement into a projected visual response. This repository currently contains the setup and research workspace. There is no playable scene yet.

## Mac setup

1. Check the shader compiler with `xcrun metal --version`. If Xcode reports a missing Metal toolchain, run `xcodebuild -downloadComponent MetalToolchain`.
2. Install [Epic Games Launcher](https://www.unrealengine.com/download), sign in and open **Unreal Engine → Library**.
3. Choose a stable editor release. Keep templates enabled and check the disk estimate before installing. Skip unused target platforms and debugging symbols.
4. Launch a blank Blueprint project and check that the viewport renders. Record the editor version before adding project assets.

## Research

The [research directory](docs/research/) separates projection mapping, webcam interaction and agent tooling. Each investigation pairs its memo with a numbered source log.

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
