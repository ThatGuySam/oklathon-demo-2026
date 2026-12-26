# StarSpace46 projection studio

- `Tease:` One native Unreal Engine 5.9 Mac project.
- `Lede:` Run the show on one projector or rehearse against the building.
- `Why it matters:` Switching views should keep the same content and logo placement.
- `Go deeper:` Restart at [Parked](#parked-2026-12-26). See the [research](../research/) and [project contract](../../PROJECT.md).

## Parked 2026-12-26

This is the place to restart the Unreal app: ready-made versions for Mac, Windows, Linux and iPad, with FFmpeg inside. The [Studio plan](2026-12-22-studio.md) is separate work by another session. It says that Sam paused all StarSpace work on 2026-12-23 as low priority.

**Mac 0.1.1 is finished and tested, but not published.** The public download is still 0.1.0, which needs FFmpeg installed separately. A first Linux version passed its tests and must be built again from newer code. The Windows app has never been built. The iPad program links, but is not an app yet.

### Read next

- [Proof for macOS 0.1.1](#proof-for-macos-011): the file, its checksum, what was tested and what was not.
- [Linux app](#linux-app): the test results of the first Linux version.
- [Windows app files](#windows-app-files-2026-12-23): what is written, and what no Windows PC has seen.
- [iPad code](#ipad-code): what is missing before it is an app.
- [Project contract](../../PROJECT.md): the package commands and the release steps.

On the Mac that built 0.1.1, `Saved/` holds more. Git ignores it, so it exists only there:

- `Saved/Release/0.1.1/`: the finished zip and its checksum. `Saved/Release/notes-v0.1.1.md` is the text for its release page.
- `Saved/Port/design/contract.md`: the design for all four systems and the order of the work.
- `Saved/Port/windows-draft/README.md`: the steps for Sam on a Windows PC and the Windows release text. Its files are in the repository already.
- `Saved/Port/linux-draft/README.md`: the Linux release text and the libraries it needs. Do not copy code from these folders. The repository is newer.

### Not written down elsewhere

- **Do not run `scripts/package-mac.sh` while `ProjectVersion` is 0.1.1.** It deletes the finished zip.
- The tag `v0.1.1` does not exist yet. It belongs on `54cfa8b`, not on the newest commit. The app was built from `12629bb`, and only documents changed between the two.
- Publish 0.1.1 as a pre-release first. Make it the main download after Sam has downloaded it with a browser and it opens. Then add a link to it on the 0.1.0 page.
- The download part of `README.md` describes 0.1.0 for now. When 0.1.1 is out, remove the FFmpeg step, say that nothing else has to be installed, and name `LICENSE.txt` beside the app. The text from `b442ace` is ready for that.
- Sam has not answered whether `Packaging/LICENSE.txt` is right. It rules out liability for Epic, but not for Sam. The suggested line is "The makers of StarSpace are not liable for any damage that comes from using it." The zip holds a copy of this file, so a change means a new zip and a new checksum.
- Sam declined to let an agent control the StarSpace window. The camera and the file picker need a person: press **C** and **N**, then **V** once to choose and once to cancel.
- Two agents reviewed the Linux code, but nobody has reviewed the finished Linux package. That review failed when the network did.
- The page of the `ffmpeg-9.0.3` release still says that its Windows programs have not run on Windows. They now have, in GitHub's tests, but not on a normal PC. Correct it with the next release.

### Next

1. **Mac 0.1.1.** Needs Sam's answer on the licence. Then publish it as above.
2. **Linux.** Build the package again from the newest commit on the Linux PC, repeat its tests, have it reviewed and publish it.
3. **Windows.** The code that needs no Unreal [passes its tests on GitHub's Windows machine](#first-run-on-windows-2026-12-26). The app itself needs a Windows PC, Sam's own or a rented one for roughly $7 to $10. A rented one that is left on costs about $39 a day.
4. **iPad.** Needs an iPad with iPadOS 27, a USB-C to HDMI adapter, a projector and Sam's Apple signing. First see whether Unreal can show the picture on a second screen. If it cannot, stop there.

### Thread

Claude Code session `464984e8-f299-4e84-9665-4ab569b77083` holds the work from the first Mac build to this section.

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

## Standalone downloads, 2026-12-22

Goal from Sam: put built apps for macOS, Windows and Linux on GitHub releases, and iOS if possible.

A packaged app differs from `UnrealEditor -game` in ways that needed changes:

- Material graphs can only be compiled in the editor. The two materials are now assets made by `scripts/unreal/make_materials.py`.
- `DesktopPlatform` has no Shipping build, and Epic's license keeps Developer modules out of public downloads. `Mac/StarFileDialogMac.mm` opens the Mac file panel directly. The old "All files" choice is gone.
- Shipping apps are sandboxed by default, which blocks FFmpeg. The project sets empty entitlements.
- The app needs its own camera permission text, in `Packaging/Mac/Info.Template.plist`.
- The app must ship both SM5 and SM6 shaders. SM6 needs an M2 and macOS 15, so an SM6-only build quits at launch on an M1. Test the older path on a newer Mac with `-sm5`. `-metalsm5` is silently ignored.
- Running the editor tools added an Android file server block with a token to `DefaultEngine.ini`. That plugin is now off.

| Platform | State | What it needs |
|---|---|---|
| macOS, Apple silicon | Packaged with `scripts/package-mac.sh` | A Developer ID certificate to remove the first-launch warning |
| iPad | Links, but is not an app yet | Its own video player and file picker, touch controls and a real iPad |
| Linux | Built once and passed its tests on one PC. Not published | A new build from this repository, tested again |
| Windows | Not built. All code, the settings and the package script are written | A Windows PC with Unreal and Visual Studio 2026. Epic does not support building for Windows from a Mac |

The rows for iPad, Linux and Windows show 2026-12-26. [Linux and iPad code](#linux-and-ipad-code-started-2026-12-23) has the details.

### Proof for macOS 0.1.0

Run on an unzipped copy of the release file, outside this checkout, on an M2 Max with macOS 27.2. The file is `StarSpace-0.1.0-macos-arm64.zip`, SHA-256 `63acc816138b4e400b42a5b6cb3e13903432688a0d9a740311b34721bb4b8537`. Rows marked *earlier build* were run on a build of the same day that differs only in shader formats and the app's display name.

| Check | Result |
|---|---|
| Smoke test, default SM6 path | PASS, and both recordings decode |
| Smoke test with `-sm5`, the path an M1 uses | PASS. An SM6-only build given the same flag quits after 2 seconds, so the flag does switch paths |
| Smoke test at 1920x1080 and 1280x720, *earlier build* | PASS. The two 1080p recordings decode at 125 and 126 frames |
| 1080p screenshots against the editor run of 2026-12-21, *earlier build* | 40 to 55 dB PSNR, and two are identical. Labels and textures looked at by eye |
| Show video from `-StarVideo`, *earlier build* | Plays |
| Open video panel, *earlier build* | Greys out other files. A video chosen from Downloads plays |
| Signature, entitlements, local paths | Valid ad-hoc signature, no entitlements, no local paths in the program |

Not tested: another Mac, a real M1, macOS 14 to 26, the first-launch warning, the camera in the packaged app, a real projector, and a long run.

## Built-in FFmpeg and more systems, started 2026-12-22

Goal from Sam: build for macOS, Windows, Linux and, if possible, iOS, and put FFmpeg inside every version so nobody installs it.

- Removed the unused `MediaAssets`, `MediaUtils` and `Projects` modules and the `ElectraPlayer` plugin.
- Added one set of helper classes for starting FFmpeg, reading video, recording and Windows or Linux cameras. They use no Unreal code, so they are tested without it. `Desktop/StarTools.cpp` tells the app where its own FFmpeg is.
- The video player and the recorder now use them. The app runs only the FFmpeg inside it, and no longer looks in Homebrew.
- Recording starts when the encoder is ready, about 2 seconds after R. The notice on screen takes 1.8 seconds of that, as in 0.1.0. Stopping before that cancels it. If H.264 does not work, the file is MPEG-4 and the message says so.
- Failures now show as a message on screen, because the panel cuts long text. An app with a missing or damaged FFmpeg says "This copy of StarSpace is incomplete. Download it again."
- A video with ruined pictures made FFmpeg run forever. The app now gives up after 5 seconds.
- FFmpeg can miss the first keyframe when it loops `.ts`, `.mts`, `.m2ts`, `.mpg`, `.avi` and `.wmv` files. Some froze on their last picture, others lost their opening at every loop. 0.1.0 did this too. The app now starts these files again itself.
- `scripts/package-mac.sh` now puts our FFmpeg and all licence texts in the app, runs every check on the finished app and only then makes the zip. `scripts/check-package.py` looks for paths from the computer that built it.
- `Packaging/LICENSE.txt` holds the terms and ships beside the app. **Sam has not read it yet.**

| Check, 2026-12-22 | Result |
|---|---|
| Smoke test on this Mac, once after each change | PASS both times |
| Editor and Shipping builds for Mac | Succeed |
| New classes called inside the Mac editor build and a packaged app, by a temporary probe that is now removed | Found the right FFmpeg, recorded H.264 and read 75 frames back |
| Native tests on this Mac with our FFmpeg 9.0.3 | 13 video and recording checks and 26 calibration checks pass |
| Native tests on Tiki (Linux) with our FFmpeg 9.0.3 | The same checks pass, recording with NVENC |
| Camera test on Tiki with fake webcams and Tiki's FFmpeg 9.1 | Passes. Our own FFmpeg has no camera input yet |

Checks after the player and recorder changed, in the Mac editor build. Most used a temporary probe that is now removed.

| Check, 2026-12-22 | Result |
|---|---|
| Smoke test, now 29 steps, with a saved and a cancelled recording | PASS. Both recordings decode |
| 1080p recording of a test pattern | H.264, 1920x1080, 30 fps, bt709 colour tags. 39.5 dB PSNR against the source video |
| Stop 0 to 0.24 seconds after start | Cancelled, nothing left on disk |
| Quit while starting and while recording | Clean exit. The running recording was saved and decodes |
| App killed while recording and playing | Both FFmpeg programs ended within a second |
| Window resized while recording, and while starting | Saved, and cancelled |
| 120 videos opened in under 2 seconds | The last one plays, and at most 3 FFmpeg programs ran at once |
| FFmpeg missing, damaged, cut short or not executable | The "incomplete" message, for playing and recording |
| Text, empty, cut, audio-only and ruined video files | Each gives a reason, and the current video keeps playing |
| Stand-in FFmpeg without H.264 | Saved as MPEG-4, and the message says so |
| Native tests on this Mac, with one new check for ruined video files | 14 video and recording checks and 26 calibration checks pass |

A review of 0.1.1 found the looping fault, a wrong recording time in the notes, a missing check for H.264 in `scripts/package-mac.sh` and a crash when the `-StarVideo` path holds an en dash. Unreal causes that crash, so the README warns about it. The other three are fixed.

| Check, 2026-12-23 | Result |
|---|---|
| 47 sample files with numbered pictures, 2.4 loops each, through the app's reader | Old code: 10 froze and 8 skipped pictures at the loop. New code: 45 loop exactly. The numbers in one DV and one MXF sample cannot be judged, and both play as before |
| Pause at the loop when the app starts a file again | 0.02 to 0.06 seconds with these small samples, which the queue of decoded frames hides. Large files paused for up to 1.6 seconds, see the second review below |
| Player killed while looping such a file | FFmpeg ends. With the old code it kept running |
| Native tests on this Mac, with one new check for looping | 15 video and recording checks and 26 calibration checks pass. The new check fails with the old code |
| Smoke test, playing a camcorder clip with an en dash in its name | PASS |
| New H.264 check, given an H.264 file, an MPEG-4 file and no file | Passes, stops and stops |

### Windows helper code, 2026-12-23

`Windows/StarProcessWindows.cpp` starts FFmpeg on Windows. The Native workflow builds it with Microsoft's compiler and tests it on GitHub, beside the Linux code. It [passed there on 2026-12-26](#first-run-on-windows-2026-12-26). This is what it is written to do:

- FFmpeg gets its own pipes and nothing else the app has open, and no window appears.
- If the app dies, Windows ends every FFmpeg that is playing. One that is recording still completes its file.
- Stop does not hang. Reads give up after 0.05 seconds, killing FFmpeg ends a write, and the wait for a dead FFmpeg ends after 5 seconds. One case is left, as on the other systems: a write waits as long as a graphics driver keeps a killed FFmpeg alive.
- Paths can hold any character. Video and recording paths can be longer than 260 characters. The path of the app itself cannot.
- The review of the first draft found four faults. It would not have compiled inside Unreal, a 5K picture went to Windows as one 59 MB write, which can fail, it started a thread in a way Microsoft advises against, and Stop could wait forever.
- The new tests cover arguments, talkative programs, time limits, programs started together, a 5K picture, a long path, and an app that is killed. They run on every system. Nothing tests that no window appears.

| Check, 2026-12-23 | Result |
|---|---|
| Windows file with Unreal's own Windows headers, llvm-mingw on this Mac | The draft fails. The new file compiles without warnings |
| Windows tests, llvm-mingw on this Mac | Compile and link. Nothing here can run them |
| Native tests on this Mac | 28 process, video and recording checks and 26 calibration checks pass |
| Same tests with the Mac's protection against shared pipes removed | The two checks for it fail, as they should |
| Native and camera tests on Tiki (Linux) with our FFmpeg 9.0.3 | All pass, recording with NVENC |
| Same tests on Tiki with NVENC refused, as on GitHub's Linux machine, which has no graphics card | One check failed, because recording started before it could be cancelled. It now uses a 5K picture, and all pass |

Not tested: anything on Windows, a real webcam on Linux, and any of the new code inside Unreal on Windows or Linux.

### Second review, 2026-12-23

Two reviews, one of the running Mac code and one of the Windows code, found four faults. All are fixed.

- **5K recordings fell behind on a busy Mac.** The pipe to FFmpeg carried 41 pictures a second at 5120x2880, and a recording needs 30. The Mac now uses a pair of sockets with a 1 MB buffer. The review proposed a blocking pipe. That made the test with a talkative program hang, because the app and the program waited for each other.
- **Large camcorder files paused at each loop**, because FFmpeg can need more than a second for its first picture. The next FFmpeg now starts early and waits. That costs one more FFmpeg while such a file plays, 270 to 560 MB with these clips.
- **Tall windows were shrunk without need.** The limit is now 2304x4096 for them. Apple's encoder takes both sides up to 4096, but bigger pictures than these need an H.264 level that fewer players know.
- **Two tests for cancelling passed when FFmpeg refused to record at all.** One now needs a recording that has started. A new check that records a 5K window covers the other.

Measured on the M2 Max, old code against new. The load was four threads that copy 5K pictures, as a stand-in for a busy app.

| Check, 2026-12-23 | Old | New |
|---|---|---|
| Recording 5120x2880 as fast as possible | 31 to 35 fps | 69 to 83 fps |
| 40 seconds of 5120x2880 in real time beside the load | 195 of 1200 pictures, the rest repeated | 1200 of 1200 |
| Longest still picture, five 1080p and 4K camcorder-style clips, 14 seconds each | 0.25 to 1.57 seconds | 0.02 to 0.03 seconds |
| 4K clip that lasts one second | 1.5 seconds | 0.7 seconds |
| 2160x3840 window | 1296x2304 | 2160x3840 |

| Check of the new code, 2026-12-23 | Result |
|---|---|
| Native tests on this Mac, with three new checks | 31 process, video and recording checks and 26 calibration checks pass, also with the thread, address and undefined behaviour sanitizers |
| 14 sample files with numbered pictures, 5 loops each | No wrong picture |
| App killed while two FFmpegs play one file | Both end within a second |
| Smoke test in a window | PASS |
| Smoke test with `-RenderOffScreen` at 5120x2880 and at 2160x3840 | PASS. All four recordings are H.264 at the expected size. They show the still built-in picture, so they say nothing about repeated pictures |

The table before this one measures the recorder alone. To see the whole app, the smoke test now keeps a clip given with `-StarVideo` until both recordings are made. Each picture of the test clips holds its own number, so a recording shows which pictures arrived. The clips last three seconds, so every recording holds one or two loops.

| Projector recording in the app, 2026-12-23, `-RenderOffScreen` | Pictures that repeat | Longest still |
|---|---|---|
| 2160x3840 window, 1080p60 `.mts` | 0 of 110 | None |
| 3840x2160 window, 4K60 HEVC `.ts` | 2 of 106 | 0.03 seconds |
| 5120x2880 window, 1080p60 `.mts` | 8 of 110 | 0.03 seconds |
| 5120x2880 window, 4K60 HEVC `.ts` | 6 of 110 | 0.03 seconds |
| The same, while Spotlight kept this Mac busy | 30 of 108 | 0.17 seconds |

No recording pauses at a loop. **A 5K recording still repeats pictures, but the recorder is no longer the reason.** While it records a 5K window, the app itself draws only 18 to 30 pictures a second, against 42 to 72 at 3840x2160. The preview is the slower view. That was not looked into further.

Not tested: 5K on a real screen, any other Mac, and the new limit for tall windows on Windows. The changed files compile on Linux, but their tests have not run there, and nothing was compiled for Windows. The Native workflow does both.

### Proof for macOS 0.1.1

The file is `StarSpace-0.1.1-macos-arm64.zip`, 382,448,366 bytes, SHA-256 `c34cf5ab76bbe5f1f5a92bcd992caca9c42d6694d496797bb7d7c0ac2a5d8300`, built from `12629bb` with the fixes of both reviews. Checks ran on this Mac on a copy that `unzip` unpacked outside this checkout. The screen was unlocked, and other work kept the Mac busy (load 10 to 18).

| Check on this file, 2026-12-23 | Result |
|---|---|
| Path check, FFmpeg libraries, native tests and smoke test in `scripts/package-mac.sh` | Pass |
| Smoke test in a window, 3456x2168, playing the numbered 4K60 HEVC `.ts` clip | PASS. 108 pictures, two loops, none repeats, longest still none |
| The same with `-sm5` and the numbered 1080p60 `.mts` clip | PASS. 109 pictures, two loops, none repeats |
| The same with `-RenderOffScreen` at 2160x3840 | PASS. 113 pictures, two loops, none repeats |
| All six recordings (the numbers above come from the projector ones) | H.264 at the size of the window |
| Screenshots from both window runs, looked at by eye | Venue, clip, warped picture, controls and shortcuts look right |
| Signature after `unzip`, and after running | Valid |

These ran on an earlier 0.1.1 file and were not repeated. Since then the way videos loop, the pipe for recordings, the limit for tall windows and the smoke test have changed.

| Check on the earlier file, 2026-12-22 | Result |
|---|---|
| Path check on the 0.1.0 app | Names only `/opt/homebrew`, twice, in the main program |
| Path check on 0.1.1, and once on its unpacked `.pak` and `.ucas` files | Nothing found |
| Native tests with the FFmpeg inside the app | Pass |
| Smoke test in a window, default path | PASS. Every FFmpeg seen running was the one in `Contents/Helpers` |
| Smoke test in a window with `-sm5`, no Homebrew in `PATH`, and macOS told to refuse Homebrew files and every program outside the app | PASS |
| Recordings from both runs | H.264, 30 fps, and all frames decode |
| Libraries used by `ffmpeg` and `ffprobe` | macOS only |
| Signature after `unzip` | Valid. The 0.1.0 way of zipping broke it for people who use `unzip` |

Unreal has no licence text for Apple's `libmetalirconverter.dylib`, which is in the app unchanged. Only its header files name a licence, Apache 2.0. Another public project quotes an Apple licence that allows sharing the library for shader conversion. Nobody here has read that licence yet.

Not tested: a copy downloaded with a browser, another Mac, a real M1, macOS 14 to 26, the camera in this build, a real projector, and a long run.

Next: publish 0.1.1 as a pre-release and have Sam try the download.

## Linux and iPad code, started 2026-12-23

Three drafts were made outside this repository: the Linux app, an iPad version that links, and the code that both share with the Mac. They go in one part at a time. Each part must build and pass its tests on the Mac.

### Camera code split from the Mac

- `StarCamera.cpp` holds the preview, the messages and the calibration for every system. It gets its pictures from `StarCameraSource`.
- On the Mac that is `Apple/StarCameraApple.mm`, which holds the old AVFoundation code. On Windows and Linux it is `Desktop/StarCameraFFmpeg.cpp`, which existed already.
- On Windows and Linux, a camera that does not start is given up after 12 seconds, because FFmpeg needs that time. While the camera is off, **N** says "next camera" there and waits for **C**, and pressing it more than once still moves one step. At first the Mac got both changes too. [The review](#review-of-the-linux-and-ipad-code) took them back.
- The draft started FFmpeg twice on the game thread when it found no camera, which would have stopped the picture for a moment on Windows and Linux. That check now runs on the camera's own thread.

| Check on this Mac, 2026-12-23 | Result |
|---|---|
| Smoke test, `-RenderOffScreen` at 1600x900 with the numbered 1080p60 `.mts` clip | PASS. 113 pictures in the projector recording, two loops, steps of 1 to 3, none repeats. Screenshots looked at by eye |
| Apple file against made-up AVFoundation cameras, with the address, undefined behaviour and thread sanitizers | All 31 checks pass each time |
| Whole camera code inside the editor build against the same made-up cameras, by a temporary test that is now removed | All 27 checks pass: **C**, **N**, one and two cameras, unplugged, busy and stuck cameras, and shutdown. Calibration drew its real pattern, saw it through a made-up camera and found the corners with an error of 0.001 |
| FFmpeg camera file on this Mac with a stand-in FFmpeg, and the same sanitizers | All 9 checks pass. The FFmpeg check runs on the other thread |
| Native tests | 31 process, video and recording checks and 26 calibration checks pass |

Not tested: a real camera on any system with this code, a real wall, and the changed FFmpeg camera file on Windows or Linux.

### File picker that answers later

The picker now hands over its answer in a callback. On the Mac it still answers before the call returns. A Linux picker will answer while the show goes on, so **V** and **L** do nothing until it has closed. The Mac file is now `Mac/StarFileDialogMac.mm`.

| Check on this Mac, 2026-12-23 | Result |
|---|---|
| Smoke test, `-RenderOffScreen` at 1600x900 with the numbered 4K60 HEVC `.ts` clip | PASS. 113 pictures in the projector recording, two loops, every step is 2, none repeats. Screenshots looked at by eye |
| The app's own commands for **V** and **L** in the editor build, by a temporary test that is now removed | All 22 checks pass |
| With the Mac file and a made-up panel | Cancel, choose a video, choose a logo. The panel starts in the last folder, and input works again each time |
| With a made-up picker that answers later | Cancel, error, choice, a second request while one is open, and an error before the call returns |
| Answers after the media, the HUD or the whole game world is gone | Nothing is opened and nothing crashes |
| Native tests | 31 process, video and recording checks and 26 calibration checks pass |

Not tested: the real Mac panel with a mouse and keys after this change.

### Linux app

- The file picker is the desktop's own, through the SDL library that Unreal already uses. A desktop without one gives a message that names `-StarVideo=` and `-StarLogo=`.
- The app uses the older SM5 shaders only. The PC that tests it cannot run SM6.
- `scripts/package-linux.sh` builds, checks, tests and compresses the app. It now refuses to run on anything but x86_64 Linux. Started on this Mac by mistake with `UE_ROOT` set, the draft would have deleted the checksum file of the finished Mac release.

**These are results of the work on the Linux PC, taken from its notes. They were not repeated here.** The PC runs Arch Linux with an NVIDIA GTX 1070. The app was built from `f05b7bb` and the drafts.

| Check | Result |
|---|---|
| Package script, with every check in it | Passes, in 16 minutes with most files already cached |
| Smoke test of that package, without a window | PASS |
| The same with an empty home folder and a false `ffmpeg` on the path, 2026-12-24 | PASS. It used only the FFmpeg inside the package |
| Smoke test in a window on a private desktop, 2026-12-24 | PASS |
| File picker: none on the desktop, a stand-in, and the real desktop portal | A clear message, cancel, and a chosen video that plays. The keys work after each |
| Camera, with made-up cameras | Both working ones show a picture. The busy one gives its error |
| Recording | H.264 with the NVIDIA card. MPEG-4 without its encoder, and the app says so |
| Closing the window | Ends with code 0, and FFmpeg is gone within 40 ms |

That app lacks the later fixes for recording and looping, the changes to the camera code and the new checks in the package script. **Build and test it again from this repository before a release.**

The stricter library check from [the review](#review-of-the-linux-and-ipad-code) stopped at two harmless files of the real package. One is a line of text named `libmsquic.so`. The other is Unreal's ONNX Runtime, which needs `libstdc++`. The check now allows both. On 2026-12-26 its lines ran alone on that package: the old ones stop, the new ones pass.

Not tested: another Linux system, an AMD or Intel card, a real webcam, a projector, a second screen, and a run longer than two minutes. Nobody looked at the screenshots of the window test, because they were deleted with the test folder.

| Check on this Mac, 2026-12-23 | Result |
|---|---|
| Editor build and smoke test with the new settings, 1080p60 `.mts` clip | PASS. 114 pictures, two loops, steps of 1 to 3, none repeats |
| `shellcheck scripts/package-linux.sh` | No findings. The script itself was not run here |
| Native tests | 31 process, video and recording checks and 26 calibration checks pass |

Not tested: a real webcam, a projector, and an AMD or Intel card. The other tests of the app on the Linux PC still wait.

### iPad code

`Apple/StarCameraApple.mm` now also builds for iOS, with its own messages for an iPad. The branch for macOS 13 is gone, because this version of Unreal needs macOS 14.

| Check of the camera file on this Mac, 2026-12-23 | Result |
|---|---|
| Compiled alone for iOS 26 and for macOS 14 | No warnings |
| The tests with made-up cameras from above, alone and inside the editor build | All 31 and all 27 checks pass again |
| Smoke test, `-RenderOffScreen` with the 1080p60 `.mts` clip | PASS. 112 pictures, two loops, steps of 1 to 3, none repeats |
| Native tests | 31 process, video and recording checks and 26 calibration checks pass |

The iPad program links from the same source. **It is not an app yet, and nothing has run on an iPad.**

- `IOS/StarVideoApple.mm` and `IOS/StarFileDialogIOS.mm` are placeholders. They say that this version cannot play, record or open files yet. The picker placeholder answers before the call returns. The real one will answer later.
- The settings allow iPads only, held sideways, on iPadOS 26 or later. Showing the projector picture on a second screen will need iPadOS 27.
- The draft told people on an iPad to start StarSpace with `-StarVideo=`, which nobody can do there. That advice now appears on computers only.

| Check on this Mac, 2026-12-23 | Result |
|---|---|
| iOS Shipping build with the command in `PROJECT.md` | Links in 23 seconds, unsigned, arm64, for iOS 26. One warning about doubled Vorbis libraries, which are Epic's |
| Search in that program | Nothing that starts other programs, no `ffprobe`, Homebrew or `DesktopPlatform`. The home folder of the builder appears 32 times, so the file must never be shared |
| Mac Shipping build | Links without compiler warnings. No Homebrew or `DesktopPlatform` in it. It was not packaged or started |
| Smoke test of the editor build, `-RenderOffScreen` at 1600x900, 1080p60 `.mts` clip | PASS. 114 pictures, two loops, steps of 1 to 3, none repeats. Screenshots looked at by eye |
| The same with the 4K60 HEVC `.ts` clip | PASS. 113 pictures, two loops, steps of 1 to 3, none repeats |
| Native tests | 31 process, video and recording checks and 26 calibration checks pass |

Not tested: everything on an iPad, an iOS cook from this commit, signing, and a packaged Mac app with any of this code. By hand on a Mac, press **C** and **N**, then **V** once to choose and once to cancel, and see that the keys still work.

Next for Linux: build the package again from this repository and finish its tests. Next for the iPad: a real iPad with iPadOS 27, an adapter and a projector, to see whether Unreal can show the picture on a second screen. If it cannot, the iPad work stops there.

### Review of the Linux and iPad code

Two reviewers read the five commits from `29538b5` to `b653258`. Each finding was checked again before anything changed. All of them were real, and none was serious. Three were about this plan and `PROJECT.md`, and are corrected there. The others:

| Problem | Now |
|---|---|
| A Mac waited 12 seconds, not 8, for a camera that does not start. With one camera, every press of **N** began the wait again | 8 seconds on a Mac, and **N** does not change that |
| Calibration timed a picture when the game took it. If the computer stopped for 0.7 seconds after a new pattern, a picture of the old one counted, and calibration failed | The camera code notes when each picture arrives, on every system |
| While the camera was off, **N** no longer named the next camera on a Mac, and two presses moved one step | It names the camera and moves with every press, or says "No camera found" |
| `package-linux.sh` passed its library check without `readelf`, and skipped Unreal's own `.so` files | It stops, and it reads those files too |
| `package-linux.sh` checked one of the two recordings for H.264 | It checks both, and stops when one cannot be read or none exists |
| `package-linux.sh` looked for `cmake` only after the Unreal build | It looks for `cmake` 3.28 or newer and the other tools first |

| Check on this Mac, 2026-12-23 | Result |
|---|---|
| The camera code before the split and now, with the same made-up cameras and 900 runs of random keys and events | 886 runs give the same pictures and the same text, apart from one shorter wording of "No camera found". The other 14 are better now. The app remembers the last camera after "No camera found", drops that message once a camera is back, and does not stay on "Starting" when **N** finds every camera gone |
| The same comparison with the code before this review | 864 of the 900 runs differed |
| The camera code inside the editor build against made-up cameras, by a temporary test that is now removed | All 31 checks pass, with a stop of 0.7 seconds at every calibration pattern too |
| Apple file alone, and a run with several threads, with the address, undefined behaviour and thread sanitizers | All 31 checks pass each time, and nothing is reported |
| The camera code with the FFmpeg file and a stand-in FFmpeg, and the same sanitizers | All 11 checks pass. There, **N** starts the camera again and gives it its full time |
| The check lines of `package-linux.sh` with ten made-up packages, and its first lines with twelve sets of tools | Only the good ones pass. `shellcheck` has no findings |
| Smoke test, `-RenderOffScreen` at 1600x900, 1080p60 `.mts` clip | PASS. 114 pictures, two loops, steps of 1 to 3, none repeats. Screenshots looked at by eye |
| The same with the 4K60 HEVC `.ts` clip | PASS. 113 pictures, two loops, every step is 2, none repeats |
| iOS Shipping and Mac Shipping builds | Both link. The iPad program is unsigned |
| Native tests | 31 process, video and recording checks and 26 calibration checks pass |

Not tested: a real camera, the changed `StarCameraFFmpeg.cpp` on Windows or Linux, and `package-linux.sh` on Linux since the change.

One small thing stays. If **N** is pressed several times while macOS asks for permission, it counts once. The 900 runs leave that question out.

### Windows app files, 2026-12-23

The file picker, the settings, an icon and `scripts/package-windows.ps1` are in the repository. **The Windows app has never been built,** and only the first part of the package script has run on Windows. Expect fixes on the first real build.

- Use Visual Studio 2026 with the v14.50 C++ tools. Visual Studio 2022 is too old for the package: Unreal's starter wants Microsoft's C++ files at 14.50.35719 or newer.
- The package script first lists everything the PC still needs, and stops. The Native workflow starts it on GitHub's Windows machine, which has no Unreal, to see that it gets that far.
- The native tests turn on every connected webcam for some seconds. They save no picture.
- The Mac and Windows package scripts now check both test recordings for H.264, as the Linux one does.

| Check on this Mac, 2026-12-23 | Result |
|---|---|
| The C++ files that Windows builds, read with Unreal's real headers and llvm-mingw's Windows headers | No errors. This checks syntax and types only, not with Microsoft's compiler |
| `package-windows.ps1` with VS Code's PowerShell grammar | No problems. There is no PowerShell on this Mac |
| `native.yml` with `actionlint` and `zizmor` | Pass |
| The new recording check of `package-mac.sh`, alone, on five made-up folders | Only the one with two H.264 files passes |
| Editor build with the new settings, then the smoke test, `-RenderOffScreen` at 1600x900, 1080p60 `.mts` clip | PASS. 113 pictures, two loops, every step is 2, none repeats. Screenshots looked at by eye |

Not tested: the file picker, the settings and the icon on Windows, and `package-mac.sh` as a whole since the change.

### First run on Windows, 2026-12-26

The Native workflow ran for the first time after the push. It has no Unreal, no webcam and no graphics card.

| Check on GitHub's machines | Result |
|---|---|
| Microsoft's compiler, with every warning counted as an error | Builds |
| Windows tests at `444dcba` ([run](https://github.com/ThatGuySam/oklathon-demo-2026/actions/runs/51990739974)) | All pass but one. After 40 failed starts, 17 more handles were open |
| The same at `864959b` ([run](https://github.com/ThatGuySam/oklathon-demo-2026/actions/runs/51991067355)), where the test counts after the first failed start | All pass, 0 more open after 40 rounds. Windows opens those handles once, so nothing leaked |
| Recording on Windows | H.264, also from a 5K picture and a tall 4K one |
| `package-windows.ps1` in both PowerShells | Stops with its list of what is missing, as it should |
| Linux tests | All pass both times |

Next: build on a Windows PC.
