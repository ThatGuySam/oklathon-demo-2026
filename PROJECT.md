# Oklathon Demo 2026

- `Tease:` Oklathon Demo 2026
- `Lede:` Rehearse media on a 3D building and align a live projector.
- `Why it matters:` The operator needs a clean output and a manual fallback at the venue.
- `Go deeper:` [Setup guide](README.md).

## Status

Native Unreal Engine 5.9 app for macOS. A Linux app built from an earlier state of this source passed its smoke test on one PC. It is not published. The venue model is an approximation based on supplied photos. Treat all optical results as unverified until measured on site.

## User and problem

An operator wants to audition local video and logos against StarSpace46, align a projector to a surface and save clean recordings from either view.

## Current scope

One projector, one selected camera and one planar four-point transform. The 3D rehearsal simulates wraparound media. It does not predict projector brightness, throw, self-shadowing or occlusion. A real corner needs separate calibration per plane. Audience motion games remain a future experiment.

## Success proof

Launch into the venue view, move the viewpoint, change the media, load a transparent logo and record. Switch to output, edit four corners and record again. Confirm both files decode without operator overlays. Test automatic calibration on a real surface and check a restart restores alignment.

## Architecture contract

The StarSpace editor target runs as a game using the engine Entry map. Runtime geometry avoids an asset import step. The FFmpeg programs inside the app, or in `Binaries/ThirdParty/FFmpeg` when run from source, read and write all video. StarSpace never looks for another copy. The iPad code has no FFmpeg. Its video and file picker parts are placeholders that only report an error. The two materials are saved assets, because a packaged app cannot compile a material graph. `scripts/unreal/make-materials.sh` rebuilds them. A shared render target feeds a procedural mesh or a flat output. Generated state and MP4 recordings live in Saved. Back up important exports separately before clearing local data. No remote service runs.

## Source-of-truth map

Read README.md for onboarding, AGENTS.md for contribution rules and docs/research for evidence. Record decisions in docs/decisions. This contract owns operational status.

## StarSpace Studio

`studio/` is an Electron app for Windows, macOS and Linux. See its [guide](docs/studio/README.md) and [plan](docs/plans/2026-12-22-studio.md). To release it: set `version` in `studio/package.json`, push, run the **Studio** workflow by hand on `main`, download its packages, check them with `scripts/studio/checksums.ts`, and create the release from that commit. The workflow never publishes anything itself. The show video lives in the `studio-media-1` pre-release and is checked by SHA-256.

## Commands and effects

| Command | Effect | Proof |
|---|---|---|
| `bash scripts/verify.sh` | Verify the local starter | Exit zero |
| `bun test ./tests/git-policy.test.ts` | Run one test file in temporary repositories | Passing tests |
| `git diff --check && git diff --cached --check` | Check changed files only | Exit zero |
| `prek install && sh scripts/hooks/install-git-policy` | Install local Git hooks | Installed hook paths |
| `xcrun metal --version` | Check the Mac shader compiler | Compiler version |
| `scripts/ffmpeg/fetch.sh mac` | Download our FFmpeg into `Binaries/ThirdParty/FFmpeg/Mac` and check its hash | `./Launch.command --check` finds `ffmpeg` and `ffprobe` |
| `./Launch.command --check` | Inspect local prerequisites | Ready message |
| `./Launch.command --build` | Compile StarSpaceEditor locally | Successful build |
| `cmake -S tests -B Saved/native -DTOOLS="$PWD/Binaries/ThirdParty/FFmpeg/Mac" && cmake --build Saved/native && ctest --test-dir Saved/native --output-on-failure` | Test the FFmpeg, camera and calibration code locally without Unreal. Run `scripts/ffmpeg/fetch.sh mac` first. `.github/workflows/native.yml` has the same steps for Windows and Linux | Every test passes |
| `./Launch.command -StarSmoke` | Run the viewport test and write captures locally | Passed message, then inspect Saved/StarSmoke and Saved/Movies |
| `./Launch.command` | Build and run the studio locally | The venue appears |
| `scripts/unreal/make-materials.sh` | Rebuild `Content/Materials` locally | Two saved materials |
| `scripts/package-mac.sh` | Build the standalone Mac app locally with FFmpeg inside, test it and zip it. Downloads our FFmpeg and opens the app for about a minute | Zip and `SHA256SUMS` in `Saved/Release/<version>`. It writes neither if a check fails |
| `UE_ROOT=PATH scripts/package-linux.sh` | On an x86_64 Linux PC with an NVIDIA card, cmake 3.28 or newer, a C++ compiler, python3 and readelf: build the standalone Linux app locally with FFmpeg inside, test it and compress it. Downloads our FFmpeg. Opens no window | Archive and `SHA256SUMS` in `Saved/Release/<version>`. It writes neither if a check fails |
| `powershell -ExecutionPolicy RemoteSigned -File scripts\package-windows.ps1` | On a Windows PC with a graphics card, Unreal, Visual Studio 2026 and Git: build the standalone Windows app locally with FFmpeg inside, test it and zip it. Lists what the PC still needs. Downloads our FFmpeg, opens the app twice, and turns on every connected webcam for some seconds without saving a picture | Zip and `SHA256SUMS` in `Saved/Release/<version>`. It writes neither if a check fails |
| `UE_BUILD_FROM_XCODE=1 "/Users/Shared/Epic Games/UE_5.9/Engine/Build/BatchFiles/Mac/Build.sh" StarSpace IOS Shipping -Project="$PWD/StarSpace.uproject" -WaitMutex` | Needs Xcode and Unreal's iOS component from the Epic Games Launcher. Link the iPad program locally. Without the first word, Unreal signs it with an Apple Development identity | `Binaries/IOS/StarSpace-IOS-Shipping`, unsigned. Never share it: it holds paths of the computer that built it |
| `open -n -W -a PATH/StarSpace.app --args -StarSmoke` | Run the viewport test on a packaged app | `PASS` in the newest `result.txt` under `~/Library/Application Support/Epic/StarSpace/Saved/StarSmoke` |
| `gh release create vVERSION FILES` | **Publish** files for anyone to download | The release page lists them with matching checksums |

## Local runtime

Run `./Launch.command` from this checkout. StarSpace opens no port. The engine's MCP server is off in `Config/DefaultEditorPerProjectUserSettings.ini` and needs `-ModelContextProtocolStartServer`. Unreal starts its own local shader cache and trace helpers. Press Command-Q to stop. Check `Saved/Logs/StarSpace.log` for runtime diagnostics. Use `./Launch.command --editor` to open Unreal Editor and press Play.

## Environments and publication

The GitHub repository has been public since 2026-12-21, so commits and release files are visible to everyone. Main runs Guardrails on push. It also runs Native, on Windows and Linux, when the FFmpeg, camera or calibration code, its tests or the Windows package script change. Never put Unreal files on those machines, because this repository is public. There is no deployment target. Commit, push and release only with explicit authority.

To release, set `ProjectVersion` in `Config/DefaultGame.ini` and the year in `Packaging/LICENSE.txt`, then run `scripts/package-mac.sh`. It stops if a check or the smoke test fails. Keep the screen unlocked, because the app waits forever for its window on a locked Mac. With `-RenderOffScreen -ResX=1600 -ResY=900` the smoke test needs no screen, but it does not test the window. Unzip the result in a new folder and run the smoke test there with `-sm5`, the path M1 Macs use. For Linux, run `scripts/package-linux.sh` from the same commit on a Linux PC. For Windows, run `scripts\package-windows.ps1` from the same commit on a Windows PC, at the screen. Each script writes `SHA256SUMS` for its own file, so a release with several needs one that lists them all. Then push and create the release from that commit. The release page needs the FFmpeg credit with its source link, and both Unreal notices from `LICENSE.txt`. The app has an ad-hoc signature and is not notarized. Do not add the engine's `DesktopPlatform` module or anything else from its Developer or Editor folders to the runtime module, because Epic's license keeps those out of public downloads.

## Sensitive-data boundary

Keep footage, identifiers, credentials and tracking data out of Git. Camera calibration processes frames locally. Record only the intended public-facing view. Test with synthetic content. The included Pelagic artwork was generated for this project on 2026-12-21.

## Active profiles

None. See .starter/project.json.

## Handoff

See [the plan and verification notes](docs/plans/2026-12-21-starspace.md). Check Git status, history and remote main for delivery state.
