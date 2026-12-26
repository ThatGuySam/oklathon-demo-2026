# Oklathon Demo 2026

- `Tease:` Oklathon Demo 2026
- `Lede:` Rehearse video on a 3D StarSpace46 building, then warp the same picture onto a real wall.
- `Why it matters:` The operator needs a clean projector output and a manual fallback at the venue.
- `Go deeper:` [Project contract](PROJECT.md).

StarSpace is an Unreal Engine 5.9 app. The download is for **Macs only**. A first Linux version passed its tests on one PC, but is not published yet. The building is estimated from photos, and nothing has been measured with a projector or at the venue yet.

## StarSpace Studio, for Windows, Mac and Linux

[StarSpace Studio](docs/studio/README.md) is the newest app here. It simulates one to three real projectors on the building at any date and time, says whether they are bright enough, sends the show to several displays, and lets people play with it through a camera.

![StarSpace Studio showing the building at 8:45 pm](docs/studio/images/studio-evening.jpg)

The Unreal app described below is separate, and its download is for Macs only.

## Download the Unreal app

[Releases](https://github.com/ThatGuySam/oklathon-demo-2026/releases) have a ready-to-run app for **Apple silicon Macs on macOS 14 or later**. It does not need Unreal Engine or Xcode. The newest one is 0.1.0, which came without FFmpeg. Version 0.1.1 has FFmpeg inside, but it is not published yet.

1. Install FFmpeg with `brew install ffmpeg`. Video and recording do not work in 0.1.0 without it.
2. Download and unzip the macOS file, then move `StarSpace.app` to Applications.
3. Open it. macOS blocks it the first time because the app is not notarized by Apple. Go to **System Settings → Privacy & Security** and choose **Open Anyway**.
4. Press **V** to choose a video.

From 0.1.1 on: if the app says "This copy of StarSpace is incomplete", part of it is missing or damaged. Download it again.

The downloaded app keeps recordings in `~/Library/Application Support/Epic/StarSpace/Saved/Movies` and corners in `Saved/StarSpace` beside it. A copy run from source uses `Saved` in this repository instead, so the two do not share corners.

| Platform | Status |
|---|---|
| macOS, Apple silicon | Available as 0.1.0 |
| macOS, Intel | Not built. The FFmpeg inside the app is for Apple silicon only |
| Windows | Not built yet. All code, the settings and the package script are written. Still needs a Windows PC with Unreal Engine |
| Linux, x86_64 | Not published yet. A first version passed its tests on one PC with Arch Linux and an NVIDIA GTX 1070. With an AMD or Intel card it will record MPEG-4, not H.264 |
| iPad | Not ready. The code links, unsigned, but cannot play, record or open files yet, and it has never run on an iPad. It needs its own video player, because iOS cannot run FFmpeg, touch controls and tests on a real iPad |

StarSpace uses Unreal® Engine. Unreal® is a trademark or registered trademark of Epic Games, Inc. in the United States of America and elsewhere.

This software uses libraries from the [FFmpeg](https://ffmpeg.org) project under the [LGPLv2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html). FFmpeg belongs to its authors, not to StarSpace. The [exact source and our build scripts](https://github.com/ThatGuySam/oklathon-demo-2026/releases/tag/ffmpeg-9.0.3) are on their own page.

## Launch from source

1. Install [Epic Games Launcher](https://www.unrealengine.com/download), sign in and install **Unreal Engine 5.9** from **Unreal Engine → Library**. Wait for the installation to finish.
2. Install Xcode and check the shader compiler with `xcrun metal --version`. If the Metal toolchain is missing, run `xcodebuild -downloadComponent MetalToolchain`.
3. Run `scripts/ffmpeg/fetch.sh mac`. It downloads the FFmpeg that StarSpace plays and records video with, and puts it in `Binaries/ThirdParty/FFmpeg/Mac`. StarSpace uses no other copy.
4. Double-click `Launch.command` in Finder, or run it from Terminal:

```sh
./Launch.command --check    # inspect prerequisites only
./Launch.command            # build, then open the studio
./Launch.command --build    # build only
./Launch.command --editor   # build, then open Unreal Editor and press Play
```

The first launch loads the new engine and compiles shaders, so it takes several minutes. Quit with **Command-Q**. Set `UE_ROOT` if the engine is not in `/Users/Shared/Epic Games/UE_5.9`. If something goes wrong, check `Saved/Logs/StarSpace.log`.

`Launch.command` works on a Mac only. On Linux, build the whole app with `scripts/package-linux.sh`. On Windows, use `scripts\package-windows.ps1`. [PROJECT.md](PROJECT.md) says what it needs.

## Controls

There are three views. The panel on screen shows the same commands as buttons, and **K** opens the full list.

| Key | Action | Key | Action |
|---|---|---|---|
| **1** | 3D preview | **S** | Save projector corners |
| **2** | Projector output | **O** | Load saved corners |
| **3** | Camera setup | **M** | Reset points |
| **Space** | Play or pause | **T** | Select the next point |
| **V** | Open video | **C** | Camera on or off |
| **L** | Open logo | **N** | Next camera |
| **X** | Clear logo | **Enter** | Run calibration |
| **D** | Reset demo content | **R** | Start or stop recording |
| **0** | Reset the 3D view | **F** | Fullscreen |
| **G** | Test grid | **H** | Hide or show controls |
| **B** | Blackout | **Esc** | Cancel, or stop recording |

| Mouse and arrows | 3D preview | Projector and camera views |
|---|---|---|
| Drag | Orbit the building | Move a corner or target |
| Scroll | Zoom | Fine-tune a slider under the pointer |
| Arrow keys | Orbit and zoom | Nudge the selected point by 1 pixel, or 10 with **Shift** |

Drag the panel itself to move it out of the way in the preview and projector views.

## Video and logo

- **Video:** press **V** and choose a file. It loops, is fitted inside a 1920x1080 frame and has no sound. Frame rates above 60 are reduced to 60. Files loop without a gap. Only a large camcorder file that lasts a second or two can pause at each loop. The current picture stays up until the first frame is ready.
- **Logo:** press **L** and choose a PNG or JPEG. A PNG with transparency keeps it. Place it with the **Logo X**, **Logo Y** and **Logo size** sliders.
- **Start with content:** `./Launch.command -StarVideo=/path/to/show.mp4 -StarLogo=/path/to/logo.png`. Neither path may contain an en dash (–), because Unreal refuses to start with one. Rename the file, or open it with **V** or **L**.

Both views use the same picture, so the content and logo placement match when you switch.

## Align the projector

**By hand.** This always works and needs no camera.

1. Move the window to the projector display and press **F** for fullscreen.
2. Press **2**, then **G** to show the test grid.
3. Drag each corner to the edge of the wall. Use the arrow keys for the last few pixels. The grid's circle should look round.
4. Press **G** to hide the grid, **S** to save and **H** to hide the controls.

Saved corners load automatically at the next launch.

**With a camera.** This has passed synthetic geometry tests only. Try it on a real wall before relying on it.

1. Put the window on the projector display. Fix the camera in place with the whole target area in view.
2. Press **3**, then **C**. macOS asks for camera permission for UnrealEditor the first time. Start the app with `Launch.command`, because running the engine binary directly from Terminal blocks the camera. **N** changes to the next camera. While the camera is off, the change waits until you press **C**.
3. Drag the four points to the target corners in the camera picture, clockwise from the top left.
4. Press **Enter**. The projector shows black, then four white markers. Keep people out of the beam. **Esc** cancels.
5. Check the result with **G**, adjust it by hand and press **S**.

If calibration fails, the previous corners stay in place. Camera frames stay in memory on this Mac. The transform fits one flat surface, so a corner of the building needs a separate setup for each wall.

## Record

Press **R** in the preview or projector view. The controls disappear, and capture begins about two seconds after you press **R**. Press **R** again to stop. If you stop before capture begins, nothing is saved. Files are silent H.264 MP4 at 30 fps and the size of the window, saved in `Saved/Movies`. Windows larger than 4096x2304, or 2304x4096 when they are taller than wide, are scaled down to fit. The app draws more slowly while it records a window larger than 4K, so such a recording can repeat pictures. If H.264 does not work, the file is MPEG-4 instead and the app says "in a basic format". Some browsers cannot play those. Resizing the window ends the recording. `Saved` is not in Git, so copy out anything you want to keep.

## System requirements

Checked 2026-12-21 against Epic's Unreal Engine 5.9 pages. "Not stated" means those pages give no figure.

| | macOS (supported now) | Windows (not built yet) | Linux (not published yet) |
|---|---|---|---|
| **OS** | [Sonoma 14.5 minimum, latest Sequoia recommended](https://dev.epicgames.com/documentation/en-us/unreal-engine/macos-development-requirements-for-unreal-engine) | [Windows 10 22H2 minimum, Windows 11 recommended](https://dev.epicgames.com/documentation/en-us/unreal-engine/hardware-and-software-specifications-for-unreal-engine) | [Ubuntu 22.04 or Rocky 8 to develop](https://dev.epicgames.com/documentation/en-us/unreal-engine/linux-development-requirements-for-unreal-engine) |
| **CPU** | M1 or M2 minimum depending on rendering features, M3 recommended | Quad-core Intel or AMD, 2.5 GHz or faster | Quad-core Intel or AMD, 2.5 GHz or faster |
| **Memory** | 16 GB minimum, 32 GB or more recommended | 32 GB recommended | 32 GB recommended |
| **GPU** | Metal 1.2 compatible | DirectX 12 card with current drivers | GeForce 2080 recommended |
| **Video memory** | Shared with system memory | 8 GB or more recommended | 8 GB or more recommended |
| **Driver** | Included in macOS | Latest stable vendor driver | NVIDIA 570+, or AMD RADV 24.2.8+ |
| **Compiler** | Xcode 26.0 minimum, 26.1.1 recommended | [Visual Studio 2026 18.0+ with the v14.50 C++ tools](https://dev.epicgames.com/documentation/en-us/unreal-engine/setting-up-visual-studio-development-environment-for-cplusplus-projects-in-unreal-engine) | clang 20.1.8 with the v26 toolchain |
| **Disk** | Not stated | Not stated | Not stated |

Epic marks Xcode 26.4 as incompatible. Check [Apple's Xcode compatibility table](https://developer.apple.com/support/xcode/) before upgrading macOS, because Epic's recommended Xcode may not support a newer system. Epic's [release notes](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes?lang=en-US) list some lower minimums than the platform pages used here.

### Targets for this tool

The target is **1920x1080 at 60 fps** on the projector. Recording is optional and runs at **30 fps**. The scene has no Lumen, Nanite or ray tracing. Video decoding and frame copies are the likely limits. On a Mac, the video chip encodes recordings.

These are project estimates. There are no benchmarks yet.

| | macOS | Windows | Linux |
|---|---|---|---|
| **Playback floor** | M1 Pro, 16 GB | 6-core CPU, 16 GB, 6 GB GPU | 6-core CPU, 16 GB, 6 GB GPU |
| **Playback and recording** | M2 Pro, M3 Pro or better, 32 GB | 8-core CPU, 32 GB, RTX 3060 12 GB, RTX 4060 or RX 7600 | 8-core CPU, 32 GB, RTX 3060 12 GB or RTX 4060 |
| **Free SSD space** | 150 GB | 150 GB | 150 GB |

The Windows and Linux floors are below Epic's editor recommendations. The Windows app has not been built yet.

To test a machine, run at 1920x1080 on a 60 Hz display for 10 minutes per stage: building only, with 1080p video, with recording, then with the camera. Discard the first run. Look for a 95th percentile frame time of 16.7 ms or less, a recorded frame count within 1% of duration x 30, and no steady memory growth.

## Research

- [Projection mapping review](docs/research/projection/memo.md)
- [Webcam tracking review](docs/research/webcam/memo.md)
- [Agent skills and integrations](docs/research/skills/memo.md)

Audience motion games remain a future experiment.

## Finished show videos

[`show/`](show/README.md) makes the ocean show for the wall and a 3D preview of it on the building. It runs on Linux and does not need Unreal.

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

`./Launch.command -StarSmoke` runs the app through every view, writes ten
screenshots and a result to `Saved/StarSmoke`, saves two recordings to
`Saved/Movies`, cancels one and plays one back. It fails if the report does not say `PASS`.
Add `-StarVideo=/path/to/clip.mp4` to record a clip instead of the built-in picture.
It cannot judge how the screen looks, so open the screenshots too. It never
turns on a camera or changes your saved corners.

`bash scripts/verify.sh` validates the starter contract, manifests, profile
definitions, Bun tests, shell syntax, and pinned GitHub Action references.
Active stack profiles add their own checks.

The Native workflow builds the FFmpeg, camera and calibration code on GitHub's
Windows and Linux machines and tests it with the FFmpeg we ship. It has no
Unreal and no camera, so it does not show that the app runs there.

Repository rulesets are preferred when the owner and GitHub plan support them.
The settings plan reports an unavailable ruleset as a capability gap while
still checking least-privilege Actions permissions.

## Deployment

Deployment is intentionally undefined until the project chooses a runtime.
Document the environment, command, approval boundary, rollback, and
post-deployment verification in `PROJECT.md` before deploying.
