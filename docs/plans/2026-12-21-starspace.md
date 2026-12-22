# StarSpace46 projection studio

- `Tease:` One native Unreal Engine 5.9 Mac project.
- `Lede:` Run the show on one projector or rehearse against the building.
- `Why it matters:` Switching views should keep the same content and logo placement.
- `Go deeper:` See the [research](../research/) and [project contract](../../PROJECT.md).

## Design and sequence

Baseline 6ea4566. The supplied oblique and elevation photos establish the repeating fins, two levels, overhang, entrance and parking lot. Dimensions and projector throw are unmeasured. Use the ocean image as art direction.

- Gate the build on a completed UE 5.9 installation, Xcode, Metal and local FFmpeg. Keep the project free of external mapping services.
- Build independent model, operator controls, media, calibration, capture, materials and launch artifacts in scratch space. Integrate serially in the primary checkout.
- Use a single media render target. The preview samples it with architectural shading. The projector samples it with a four-point warp. A shared content source avoids separate decoders drifting. The warp compensates for real placement and stays out of the idealized 3D view.
- A single HUD owns session state. Camera capture is opt-in. Fit the camera-to-projector transform using sequential light markers. Preserve manual settings on an invalid solve.
- Verify geometry with synthetic inputs, compile with UnrealBuildTool and inspect real renders and recordings. Reserve optical accuracy, brightness and latency for an on-site test.

## Progress

The first standalone calibration test exposed a target outside the projector footprint that the test expected to reject. Review the geometry and rerun before integration.

### Integration, 2026-12-21 evening

Environment: baseline 6ea4566 plus uncommitted project files, UE 5.9 from the launcher, macOS 27.2, Apple clang 21 with the macOS 27.3 SDK, FFmpeg 9.0.1.

The build succeeds and the smoke test passes at 1280x720 and 1920x1080. Every view was inspected by eye at 1280x720 across the runs, and the preview panel at 1920x1080. Fixes made on the way:

- Private `FFrameRate` clashed with the engine type. Apple's CarbonCore `FVector` clashed until the camera file included `Mac/MacSystemIncludes.h` first.
- The smoke test passed while every label in the operator panel was missing. Canvas skips text without a `UFont`, so the HUD now uses the engine font. The smoke run now captures each panel.
- Terminal declares no camera use, so the camera could never start from `Launch.command`. Normal launches now open the app bundle.
- Unreal ignores a requested exit status on macOS. The launcher reads the smoke report instead.
- Runtime logs went to `~/Library/Logs`. They now go to `Saved/Logs`.
- The engine's MCP server tried to start with the show. It is now off for this project.

| Proof | Result |
|---|---|
| `Saved/StarSmoke/20261221-203603` at 1280x720 | PASS. Recordings decode at 122 and 126 frames, 30 fps |
| `Saved/StarSmoke/20261221-203726` at 1920x1080 | PASS. Recordings decode at 121 and 126 frames, 30 fps |
| Panel shown before recording | Played back with no controls in the picture |
| Corners saved, reset and reloaded | Unchanged |
| Transparent logo, `Saved/StarSmoke/20261221-203430` | Transparency kept |
| Normal launch through the app bundle | Reached the ready message and quit cleanly |

Average frame rate during the 1080p recordings was about 102 to 112 fps over three seconds each. This is a log-based observation, not a benchmark.

Still to do: real keyboard and mouse input, file dialogs, fullscreen on a second display, camera permission, camera calibration on a real wall, brightness, latency and a long run. The two `LogEnhancedInput` errors at startup come from the engine before the HUD starts and had no visible effect.

### Calibration geometry

The original negative test accidentally put corners outside the camera view. Separate synthetic checks now exercise camera limits and projector limits. All 26 assertions passed with Apple clang in C++20 mode, including a perspective test with maximum normalized corner error 0.00115. The Mac preflight passed for Metal and FFmpeg and blocked startup while Epic staged UE 5.9.

## Handoff for 2026-12-21

The Mac now builds the native demo. On the working tree based on `6ea4566`, the 20:32:29 [viewport test](../../Source/StarSpace/StarSmoke.cpp) reported PASS. The local Saved/StarSmoke captures show the building preview. FFprobe found 1280×720 H.264 recordings for preview and projector in Saved/Movies. These short runs do not establish sustained 1080p60 performance.

- Start with the [operator guide](../../README.md) for launch, controls, system requirements and recording.
- See the [building](../../Source/StarSpace/StarBuilding.cpp) for the photo-based proportions and the [calibration tests](../../tests/CalibrationTest.cpp) for corner fitting.
- **⚡️ Oklathon Demo** (Codex, `01a29b60-e32d-74f0-9819-d17d54a02cee`) contains the reference photos and Sam's decision to use Unreal throughout. Sam assigned the building to Astra and implementation to Opus. One Opus agent integrated and tested the modules.

Next, project the grid on one flat wall, mark the four target corners in the selected camera and compare automatic alignment with the manual fit. Verify the saved mapping after a restart before using it live.

## Projection renders, started 2026-12-21

Goal from Sam: a working render of the 3D building with the visual projected onto it, plus the visual to map onto the building, both as video files. All new work goes on Tiki's 2 TB drive.

- Tiki has no Unreal, so `show/` draws the wall video with OpenGL and lights a Blender model with it. See the [show guide](../../show/README.md).
- Building size was re-solved from a public photo. Unreal's `StarBuilding.cpp` has not been changed to match.
- Working files are in `Saved/Show` in the checkout at `/run/media/tiki/Obsidian/Code/oklathon-demo-2026`. `visual/` holds the wall frames and `render/` the 3D frames. The 3D pass resumes by skipping frames already there.

### Result, 2026-12-22

All 960 frames of the 3D pass are rendered and the four videos are in `Saved/Show/final` with `SHA256SUMS`. That folder is not in Git.

| Check | Result |
|---|---|
| Every video decoded start to finish | 960 frames, 32 s, 30 fps, H.264 |
| Wall frames, `show/check_visual.py` | No jumps on either wall |
| 3D frames, `show/check_render.py` | None missing or black. The only jumps are the planned lamp flicker and switch-off before frame 42 |
| Render from the solved camera against the public photo | Beams, windows, door and roof edge line up on the front. The side roofline drifts slightly |
| Frames decoded from the finished 3D video | Looked at across the whole show |

Not tested: a real projector, brightness, the corner pin on the wall, and the wall videos inside the Unreal app.

Next: measure the front wall, compare the windows with the alignment picture, then try the corner-pin file on site.
