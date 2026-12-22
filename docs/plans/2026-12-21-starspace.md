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

The original negative test accidentally put corners outside the camera view. Separate synthetic checks now exercise camera limits and projector limits. All 26 assertions passed with Apple clang in C++20 mode, including a perspective test with maximum normalized corner error 0.00115. The Mac preflight passed for Metal and FFmpeg and blocked startup while Epic staged UE 5.9.

## Handoff for 2026-12-21

The Mac now builds the native demo. On the working tree based on `6ea4566`, the 20:32:29 [viewport test](../../Source/StarSpace/StarSmoke.cpp) reported PASS. The local Saved/StarSmoke captures show the building preview. FFprobe found 1280×720 H.264 recordings for preview and projector in Saved/Movies. These short runs do not establish sustained 1080p60 performance.

- Start with the [operator guide](../../README.md) for launch, controls, system requirements and recording.
- See the [building](../../Source/StarSpace/StarBuilding.cpp) for the photo-based proportions and the [calibration tests](../../tests/CalibrationTest.cpp) for corner fitting.
- **⚡️ Oklathon Demo** (Codex, `01a29b60-e32d-74f0-9819-d17d54a02cee`) contains the reference photos and Sam's decision to use Unreal throughout. Sam assigned the building to Astra and implementation to Opus. One Opus agent integrated and tested the modules.

Next, project the grid on one flat wall, mark the four target corners in the selected camera and compare automatic alignment with the manual fit. Verify the saved mapping after a restart before using it live.
