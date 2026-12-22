# Oklathon Demo 2026

- `Tease:` Oklathon Demo 2026
- `Lede:` Use a webcam to control a projected Unreal scene.
- `Why it matters:` The demo needs to work under venue lighting and recover from tracking loss.
- `Go deeper:` [Setup guide](README.md).

## Status

Discovery. Choose a repeatable way to project a webcam-controlled Unreal scene from a Mac. No engine version or venue hardware has been validated for this project. Use Git history and the Guardrails run for the last verified repository revision.

## User and problem

A visitor should be able to change the projected scene by moving in front of a camera. The operator needs to recover quickly when tracking drops out.

## Current scope

Evaluate projection mapping, live camera input and agent tooling. Start with a single projector as a test assumption. Confirm the projector model, throw distance, surface geometry and available lighting on site before choosing a calibration workflow. Multi-machine synchronization and a public release are outside the initial test.

## Success proof

On the intended hardware, display a corner grid and align it to the surface. Move one hand across the frame and confirm that the projected marker follows in the same direction. Cover the camera and verify a usable fallback. Restart and check that alignment survives. Record observations and measured latency in docs/verification before declaring the demo ready.

## Architecture contract

The proposed runtime is local and stops with the editor. Keep authored project files and reviewed calibration settings in Git. Rebuild generated caches locally. No runtime service or last-known-good build exists yet.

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

## Local runtime

No project executable yet. Launch the editor through Epic Games Launcher for the first hardware test. No server or port is required by this repository.

## Environments and publication

The private GitHub main branch runs Guardrails on push. There is no deployment target. Commit and push only with explicit authority.

## Sensitive-data boundary

Keep footage, camera identifiers, credentials and identifiable tracking data out of Git. Process frames in memory by default. Use synthetic fixtures for reproducible tests.

## Active profiles

None. See .starter/project.json.

## Handoff

Use git status, git log and the remote main revision for delivery state. The next milestone is a hardware smoke test after the research review.
