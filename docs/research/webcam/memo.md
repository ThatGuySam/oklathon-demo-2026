# Webcam-driven realtime visuals and games with Unreal on Apple Silicon

- `Tease:` Evidence for webcam tracking.
- `Lede:` Use this review to plan the webcam tracking test on macOS.
- `Why it matters:` The operator needs a repeatable setup at the venue.
- `Go deeper:` [Inspect the source log](sources.md).

This memo covers the Oklathon Demo 2026 project, which is interactive projection mapping and webcam-driven games in Unreal Engine on macOS. It covers tracking, latency, privacy, and fallback for a live, in-person demo on an Apple Silicon Mac.

- Date: 2026-12-21
- Status: complete. 102 distinct sources opened and read (90 read, 12 partial with the relevant passage). Log with URLs, access status, and per-link contribution: [sources.md](sources.md). Bracketed numbers such as [55](https://forums.unrealengine.com/t/unreal-engine-5-4-video-capture-problem/1880166) refer to rows in that log.
- Scope: hardware and software choices, latency budget, macOS-specific failure modes, privacy handling, and fallback design for one in-person demo. Out of scope: art direction, purchasing, legal advice.

## Short answer

Do the tracking outside Unreal. A helper app owns the webcam, runs pose tracking (Apple Vision or pinned MediaPipe), and sends joints to Unreal over localhost OSC. Unreal's own Mac webcam path has failed repeatedly through 5.4 [55](https://forums.unrealengine.com/t/unreal-engine-5-4-video-capture-problem/1880166)[56](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683)[58](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[59](https://forums.unrealengine.com/t/macos-cant-find-any-video-or-sound-capture-devices-on-ue4/476901?page=2). Light the players, lock exposure, and expect roughly 110–230 ms camera-to-projector (estimate). Before doors open, turn off macOS Reactions, grant camera permission by hand, block sleep, and check Game Mode. Process frames in memory only, record nothing, do no identification, and post a sign. Keep a gamepad and an attract loop ready as fallbacks. Main uncertainty: the review found no end-to-end measurement for this setup, so measure on the real rig.

## Local context

- The first test targets one projector on Apple Silicon. Confirm the editor version, projector, lighting and player count before rehearsing.

## What the evidence says

### 1. Unreal's built-in webcam path is unreliable on Mac

- Epic's live-capture page describes the Media Player + Media Texture workflow but never mentions macOS [1](https://dev.epicgames.com/documentation/en-us/unreal-engine/playing-live-video-captures-in-unreal-engine). The Media Framework reference documents capture only for WmfMedia (Windows) and AndroidCamera. AvfMedia appears only as a log category [85](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-technical-reference-for-unreal-engine).
- Practitioners report failures from 2019 to 2025: empty device lists, no permission prompt, a regression in 5.3 compared with 5.2, a crash on 5.3 when the plist key is missing, and on 5.4 no crash but still no video. Capture cards show up only as audio devices [2](https://forums.unrealengine.com/t/unreal-not-seeing-capture-card-macos/487817)[55](https://forums.unrealengine.com/t/unreal-engine-5-4-video-capture-problem/1880166)[56](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683)[57](https://forums.unrealengine.com/t/ue5-media-player-no-video-audio-found-mac/569233)[58](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[62](https://forums.unrealengine.com/t/built-in-mac-camera-recognized-in-windows-but-not-mac/135279).
- One reported fix for a packaged build combines three things: plist keys in `Build/Mac/Resources/Info.template.plist`, the `com.apple.security.device.camera` entitlement, and an explicit AVFoundation permission request in code [59](https://forums.unrealengine.com/t/macos-cant-find-any-video-or-sound-capture-devices-on-ue4/476901?page=2). UE 5.3+ sets the plist and entitlement paths via `TemplateMacPlist` and `PremadeMacEntitlements` in `DefaultEngine.ini` [60](https://pgaleone.eu/unrealengine/macos/2024/07/06/codesigning-notarization-issues/). Apple says a missing key or entitlement terminates the app [15](https://developer.apple.com/documentation/avfoundation/requesting-authorization-to-capture-and-save-media)[18](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.device.camera).
- Older plugins (WebCameraFeed, UE 4.18) say the camera "won't work in the editor" on Mac and only works in a packaged build with a plist [7](https://github.com/bakjos/WebCameraFeed).
- Neural Network Engine (NNE) doesn't say which runtimes work on macOS [11](https://dev.epicgames.com/documentation/en-us/unreal-engine/neural-network-engine-overview-in-unreal-engine). Running ML models inside Unreal on a Mac is unverified.

### 2. Tracker options on Apple Silicon

| Option | Evidence for | Evidence against |
|---|---|---|
| **Swift helper + Apple Vision → OSC** | First-party and on-device. Body pose (19 points, macOS 11+) and hand pose (21 points) [13](https://developer.apple.com/documentation/vision/detecting-human-body-poses-in-images)[17](https://developer.apple.com/documentation/vision/vndetecthumanhandposerequest)[70](https://developer.apple.com/videos/play/wwdc2020/10653/). Person segmentation macOS 12+, instance masks macOS 14+ (up to 4 people) [12](https://developer.apple.com/documentation/vision/vngeneratepersonsegmentationrequest)[71](https://developer.apple.com/videos/play/wwdc2023/111241/)[86](https://developer.apple.com/documentation/vision/vngeneratepersoninstancemaskrequest). Late frames are dropped by default [69](https://developer.apple.com/documentation/avfoundation/avcapturevideodataoutput/alwaysdiscardslatevideoframes) | Fewer joints. 3D pose follows only the most prominent person [71](https://developer.apple.com/videos/play/wwdc2023/111241/). Accuracy drops in crowds, with loose clothing, and when the subject is under ⅓ of the frame height [13](https://developer.apple.com/documentation/vision/detecting-human-body-poses-in-images)[70](https://developer.apple.com/videos/play/wwdc2020/10653/). No published Mac timings |
| **MediaPipe (Python or Swift) → OSC** | 33 landmarks, multiple poses, segmentation; supports macOS [5](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker)[30](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker)[31](https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter)[32](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker/python). On M1, GPU took 13–25 ms vs 77–80 ms on CPU (heavy model, 640×360) [33](https://github.com/google-ai-edge/mediapipe/issues/6216) | The macOS GPU path regressed twice in 2026: a silent fallback to CPU in 0.10.31, and missed hands and faces in 1.1.1–1.2.3 (maintainer says fixed in 1.3.0) [33](https://github.com/google-ai-edge/mediapipe/issues/6216)[34](https://github.com/google-ai-edge/mediapipe/issues/6413)[28](https://github.com/google-ai-edge/mediapipe/issues?q=macos+gpu+python). Fails with overlapping people, limb flips, fast spins, and distant players [80](https://www.it-jim.com/blog/mediapipe-for-sports-apps/). Weak on atypical bodies such as infants [81](https://arxiv.org/abs/2406.17382) |
| **TouchDesigner + mediapipe-touchdesigner** | No install needed, runs on Mac, reports a delay metric [61](https://github.com/torinmb/mediapipe-touchdesigner) | Chromium/WASM path; input capped at 720p; at least 3 frames of delay in one build [61](https://github.com/torinmb/mediapipe-touchdesigner) |
| **Existing bridges** (mediapipeosc Electron app) | Ready-made OSC message schema [4](https://github.com/fredeerock/mediapipeosc) | Undated, unmeasured [4](https://github.com/fredeerock/mediapipeosc) |
| **iPhone as sensor** | ARKit body/face tracking [46](https://dev.epicgames.com/documentation/en-us/unreal-engine/recording-face-animation-on-ios-device-in-unreal-engine)[102](https://developer.apple.com/documentation/arkit/arbodytrackingconfiguration); Continuity Camera works wired [26](https://support.apple.com/en-us/102546) | Phone calls, unlocking, or Wi-Fi drops interrupt it [26](https://support.apple.com/en-us/102546). Live Link needs a network, not just USB [46](https://dev.epicgames.com/documentation/en-us/unreal-engine/recording-face-animation-on-ios-device-in-unreal-engine) |
| **Depth cameras** | Orbbec SDK v2 lists macOS (tested on M2) [47](https://github.com/orbbec/OrbbecSDK_v2) | ZED has no Mac SDK [50](https://docs.stereolabs.com/docs/installation). RealSense on Mac is incomplete and needs sudo [48](https://github.com/IntelRealSense/librealsense/blob/master/doc/installation_osx.md). Azure Kinect is retired [49](https://learn.microsoft.com/en-us/azure/kinect-dk/)[90](https://neural-lab.com/blog/azure-kinect-discontinued) |

### 3. Latency budget (estimate built from separate measurements)

| Stage | Evidence | Estimate |
|---|---|---|
| Camera exposure + USB at 30 fps | ~100 ms measured across 3 USB cameras [19](https://transitiverobotics.com/blog/webrtc-latency-breakdown/). 58 ms at 120 fps MJPEG [20](https://forums.developer.nvidia.com/t/minimizing-video-latency-between-camera-and-program-memory/245890) | 60–100 ms |
| Inference | 13–25 ms MediaPipe GPU on M1 [33](https://github.com/google-ai-edge/mediapipe/issues/6216) | 10–30 ms |
| OSC into Unreal | OSC plugin events arrive on the game thread [94](https://github.com/lifelike-and-believable/VMCLiveLink/pull/132). One practitioner measured 60–80 ms from network input to screen vs ~25 ms for the mouse [95](https://forums.unrealengine.com/t/lower-latency-from-input-device/773662) | 0–1 frame plus render |
| Unreal render at 60 Hz | Inference | 17–50 ms |
| Projector | 24–50 ms in 2015 reviews [22](https://www.projectorcentral.com/projector-input-lag.htm). 16.7 ms at 60 Hz on DLP (vendor figure) [25](https://www.benq.com/en-ap/knowledge-center/knowledge/benq-input-lag-and-gaming-projector-performance.html). Frame interpolation can add over 100 ms [22](https://www.projectorcentral.com/projector-input-lag.htm) | 16–50 ms |
| **Total** | | **~110–230 ms (inference)** |

Perception: people notice tens of milliseconds in direct touch tasks [29](https://sites.ualberta.ca/~wfb/publications/C-2014-GI-Latency.pdf). Coarse full-body play is more forgiving, but no source here measured the threshold for body-driven games. Treat 100–150 ms as a target, not a proven limit (judgment).

The biggest controllable risks:

- **Low light halves the frame rate.** A Logitech C920 measured 14.99 fps with auto-exposure priority on vs 29.9 fps with it off, in the same room [76](https://github.com/omacom/omarchy/issues/18863)[77](https://github.com/TheOrcDev/videorc/issues/1066)[82](https://web.camera/guides/webcam-fps-low-light). That alone adds 33+ ms and motion blur.
- **Projector processing.** Use native resolution and game/fast mode, and turn off interpolation and keystone [22](https://www.projectorcentral.com/projector-input-lag.htm)[25](https://www.benq.com/en-ap/knowledge-center/knowledge/benq-input-lag-and-gaming-projector-performance.html).
- **Smoothing.** Use a 1€ filter (speed-adaptive) rather than a fixed moving average [72](https://gery.casiez.net/1euro/)[73](https://github.com/Dan21C/projection-trail).

### 4. macOS-specific traps

- **Reactions.** These are on for all camera apps by default on macOS 14+ and render effects into the video stream. An app can read the setting but cannot turn it off [43](https://developer.apple.com/documentation/avfoundation/avcapturedevice/reactioneffectsenabled)[45](https://developer.apple.com/documentation/avfoundation/avcapturedevice/reactioneffectgesturesenabled). Users report accidental thumbs-up and hearts effects [41](https://actsofvolition.com/2024/03/is-your-mac-making-mystery-thumbs-up-bubbles-on-video-calls/). Turn off Reactions/Gestures in the Video menu or Control Center, and check Portrait, Studio Light, and Center Stage [35](https://support.apple.com/guide/mac-help/use-the-camera-mchlp2980/mac).
- **Camera permission can't be pre-approved through device management.** MDM's privacy-preferences policy can only *deny* camera access [100](https://support.apple.com/guide/deployment/privacy-preferences-policy-control-payload-dep38df53c2a/web). Grant it by hand on the demo Mac, under the final app's signature [15](https://developer.apple.com/documentation/avfoundation/requesting-authorization-to-capture-and-save-media)[27](https://support.apple.com/guide/mac-help/control-access-to-your-camera-mchlf6d108da/mac).
- **Game Mode.** A full-screen game gets top CPU/GPU priority while background tasks are reduced [78](https://support.apple.com/en-us/105118). A separate tracker app is a background task, so test both settings. **App Nap** throttles background apps unless they hold an activity assertion (`.userInteractive` / `.latencyCritical`) [64](https://developer.apple.com/documentation/foundation/processinfo/beginactivity(options:reason:)[65](https://developer.apple.com/library/archive/documentation/Performance/Conceptual/power_efficiency_guidelines_osx/AppNap.html)[99](https://developer.apple.com/documentation/foundation/processinfo/activityoptions). Use `caffeinate -dis` during the show [66](https://ss64.com/mac/caffeinate.html).
- **Camera controls.** macOS has no built-in manual exposure control [82](https://web.camera/guides/webcam-fps-low-light). Lock exposure, gain, and white balance with `uvc-util` or the Webcam Settings app; the app's saves are reportedly flaky [67](https://github.com/jtfrey/uvc-util)[93](https://apps.apple.com/us/app/webcam-settings/id533696630?mt=12). Set the frame rate under `lockForConfiguration` [68](https://developer.apple.com/documentation/avfoundation/avcapturedevice/activevideominframeduration).
- **Projection output.** nDisplay doesn't run on macOS [38](https://forums.unrealengine.com/t/ndisplay-for-mac-os/1655444)[39](https://forums.unrealengine.com/t/ndisplay-on-apple-m3-metal/1629949). For warping and masking, publish Unreal's output via the SyphonLink plugin (UE 5.6/5.7 on Apple Silicon, GPU-only) into MadMapper or Resolume [36](https://github.com/cariasmatico/UE5-Syphon)[37](https://forum.garagecube.com/viewtopic.php?f=29&t=9552)[91](https://github.com/Syphon/Syphon-Framework). Syphon works only within one machine [42](https://renderwave.io/blog/syphon-vs-ndi-mac-vj).
- **Thermals.** Check thermal pressure with `sudo powermetrics --samplers thermal` during a full-length rehearsal [96](https://statspace.app/guides/mac-thermal-throttling). Pro and Max laptops reportedly hold their clocks; single-fan models are more at risk [97](https://forums.macrumors.com/threads/m4pro-mbp-temps-during-gaming.2451243/).

### 5. Privacy

- **US federal.** The FTC defines biometric information broadly: face images and "characteristic movements or gestures" of a person who can be identified [51](https://www.ftc.gov/system/files/ftc_gov/pdf/p225402biometricpolicystatement.pdf). A webcam feed of visitors falls under this definition even without recognition.
- **Detection vs recognition.** FPF says properly designed detection creates no personally identifiable information, while recognition creates templates and needs stronger consent [87](https://fpf.org/blog/fpf-releases-understanding-facial-detection-characterization-and-recognition-technologies-and-privacy-principles-for-facial-recognition-technology-in-commercial-applications/). EDPB guidance (EU, used here as a well-reasoned reference) says the stricter Article 9 rules apply only when processing aims at *unique identification*. It also says to offer a non-biometric alternative [52](https://www.edpb.europa.eu/sites/default/files/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf).
- **Oklahoma.** SB 546 takes effect 2027-01-01. It counts biometric data as sensitive only when processed to identify someone, applies above 100k consumers (or 25k plus data-sale revenue), and is enforced only by the Attorney General [53](https://www.dwt.com/blogs/privacy--security-law-blog/2026/03/oklahoma-privacy-law-sb-546)[54](https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20260327-oklahoma-enacts-nations-twentieth-state-comprehensive-privacy-law). A one-off demo is likely below these thresholds (inference, not legal advice). The demo date relative to 2027-01-01 is unknown `[ask Sam]`. I couldn't read the Illinois and Texas statutes (see log).
- **Practical posture.** Process frames in memory only. Send only joint coordinates over localhost. Never write frames to disk and run no face recognition. Keep the camera's green light visible [27](https://support.apple.com/guide/mac-help/control-access-to-your-camera-mchlf6d108da/mac). Post a sign saying what the camera does, and offer a non-camera way to play [52](https://www.edpb.europa.eu/sites/default/files/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf).

### 6. Fallback and operations

- Exhibit practice: aim to earn the first interaction in about 8 seconds, reset after idle, run offline, and test with first-time visitors under real lighting [74](https://www.triptych.co/services/interactive-museum-exhibits). Visitors arrive mid-session, so the screen must make sense from any state [75](https://arxiv.org/abs/1906.01071).
- Use Enhanced Input so body, gamepad, and mouse all drive the same Input Actions. Swap mapping contexts when tracking degrades. `InjectInputForAction` can feed recorded input [84](https://dev.epicgames.com/documentation/en-us/unreal-engine/enhanced-input-in-unreal-engine).
- Watch tracker health: warn when measured fps stays below 0.8× the target for more than 5 seconds [77](https://github.com/TheOrcDev/videorc/issues/1066). Timestamp UDP packets and drop stale ones [101](https://github.com/getnamo/UDP-Unreal). Receive off the game thread if jitter shows up [94](https://github.com/lifelike-and-believable/VMCLiveLink/pull/132).
- The OBS virtual camera can feed prerecorded video into the tracker for rehearsal or as a last resort [83](https://obsproject.com/kb/virtual-camera-guide)[89](https://obsproject.com/kb/macos-permissions-guide). Use only footage of people who agreed to it.

## Recommendation for the in-person demo

1. **Architecture.** A tracker helper (Swift + Vision first; MediaPipe at a pinned version if you need 33 points) owns the camera and sends normalized joints, confidence, and a timestamp over OSC to `127.0.0.1`. Unreal receives with the OSC plugin and smooths with a 1€ filter [9](https://dev.epicgames.com/documentation/en-us/unreal-engine/osc-plugin-overview-for-unreal-engine)[72](https://gery.casiez.net/1euro/). Don't depend on the Unreal Media Player for the camera [55](https://forums.unrealengine.com/t/unreal-engine-5-4-video-capture-problem/1880166)–[59](https://forums.unrealengine.com/t/macos-cant-find-any-video-or-sound-capture-devices-on-ue4/476901?page=2). (Choosing Vision first is a judgment call: it is first-party, while MediaPipe's macOS GPU path regressed twice in 2026 [33](https://github.com/google-ai-edge/mediapipe/issues/6216)[34](https://github.com/google-ai-edge/mediapipe/issues/6413). A one-day comparison on the demo Mac settles it.)
2. **Room setup.** Put the camera beside the projector, facing the players. Light the player zone, not the projection surface. Lock exposure and white balance, and confirm 30 fps or better on the operator overlay [76](https://github.com/omacom/omarchy/issues/18863)[67](https://github.com/jtfrey/uvc-util). Keep players at least ⅓ of the frame height [13](https://developer.apple.com/documentation/vision/detecting-human-body-poses-in-images).
3. **Output.** Run Unreal full-screen straight to the projector at native resolution, with game mode on and keystone off [22](https://www.projectorcentral.com/projector-input-lag.htm)[25](https://www.benq.com/en-ap/knowledge-center/knowledge/benq-input-lag-and-gaming-projector-performance.html). Add Syphon → MadMapper only if real surface mapping is needed [36](https://github.com/cariasmatico/UE5-Syphon).
4. **Pre-doors checklist.**
   - Grant camera permission and quit other camera apps [100](https://support.apple.com/guide/deployment/privacy-preferences-policy-control-payload-dep38df53c2a/web)[73](https://github.com/Dan21C/projection-trail).
   - Turn off Reactions/Gestures and other video effects [45](https://developer.apple.com/documentation/avfoundation/avcapturedevice/reactioneffectgesturesenabled).
   - Run `caffeinate -dis` and check Game Mode [66](https://ss64.com/mac/caffeinate.html)[78](https://support.apple.com/en-us/105118).
   - Confirm thermal pressure is Nominal after a 30-minute run [96](https://statspace.app/guides/mac-thermal-throttling).
   - Load the saved camera-to-surface calibration (homography) [73](https://github.com/Dan21C/projection-trail).
   - Keep a spare webcam and cable on hand.
5. **Fallback ladder.**
   - Body tracking is the default.
   - When no person is detected or fps drops, prompt on screen, then auto-switch to a gamepad context [84](https://dev.epicgames.com/documentation/en-us/unreal-engine/enhanced-input-in-unreal-engine)[77](https://github.com/TheOrcDev/videorc/issues/1066).
   - If the camera fails, play the attract loop and offer gamepad play.
   - If Unreal crashes, play the attract video, and have a one-command restart.
   - Reset to the attract state after idle [74](https://www.triptych.co/services/interactive-museum-exhibits).
6. **Privacy.** Record nothing, identify no one, and post a sign along the lines of: "This camera tracks body position to play. No images are saved. No face recognition." Offer gamepad play as the opt-out [51](https://www.ftc.gov/system/files/ftc_gov/pdf/p225402biometricpolicystatement.pdf)[52](https://www.edpb.europa.eu/sites/default/files/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf)[87](https://fpf.org/blog/fpf-releases-understanding-facial-detection-characterization-and-recognition-technologies-and-privacy-principles-for-facial-recognition-technology-in-commercial-applications/).

## What to avoid

- Depending on in-editor webcam capture, or on any Unreal Media Player capture path, for the show [58](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914).
- Upgrading MediaPipe, macOS, or Unreal in the week before the show without re-testing [34](https://github.com/google-ai-edge/mediapipe/issues/6413).
- Projector frame interpolation or "cinema" modes [22](https://www.projectorcentral.com/projector-input-lag.htm).
- Windows-only tools on the Mac: nDisplay, the ZED SDK, the NDI plugin as of 2022 [37](https://forum.garagecube.com/viewtopic.php?f=29&t=9552)[38](https://forums.unrealengine.com/t/ndisplay-for-mac-os/1655444)[50](https://docs.stereolabs.com/docs/installation).
- Any face recognition or stored templates. That changes the legal category [52](https://www.edpb.europa.eu/sites/default/files/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf)[53](https://www.dwt.com/blogs/privacy--security-law-blog/2026/03/oklahoma-privacy-law-sb-546).

## Claim checks

| Claim | Observation and scope | Would change if |
|---|---|---|
| Unreal's Mac webcam path is unreliable | Forum reports, UE4–5.4, M1-era hardware, no Epic fix confirmed [55](https://forums.unrealengine.com/t/unreal-engine-5-4-video-capture-problem/1880166)–[58](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914). The UE-87136 "fix 5.2" note is a search snippet only (403) | A UE 5.6+ build lists and opens the webcam in a packaged app on the demo Mac |
| End-to-end ~110–230 ms | Built from separate measurements on Linux/Jetson/projector reviews [19](https://transitiverobotics.com/blog/webrtc-latency-breakdown/)[20](https://forums.developer.nvidia.com/t/minimizing-video-latency-between-camera-and-program-memory/245890)[22](https://www.projectorcentral.com/projector-input-lag.htm)[33](https://github.com/google-ai-edge/mediapipe/issues/6216). Not measured on a Mac | A glass-to-glass test on the real rig (timer mirror or LED + photosensor) [19](https://transitiverobotics.com/blog/webrtc-latency-breakdown/)[21](https://github.com/pipe/g2g) |
| Reactions can contaminate the feed | Apple docs: enabled by default for all macOS apps; renders into the video stream [43](https://developer.apple.com/documentation/avfoundation/avcapturedevice/reactioneffectsenabled)[45](https://developer.apple.com/documentation/avfoundation/avcapturedevice/reactioneffectgesturesenabled) | Testing shows tracker frames are unaffected |
| Low light halves the frame rate | Measured on Linux/Windows with a C920 and a Dell webcam [76](https://github.com/omacom/omarchy/issues/18863)[77](https://github.com/TheOrcDev/videorc/issues/1066). macOS behavior is inferred | The fps overlay holds 30 under venue lighting |
| Demo likely outside Oklahoma SB 546 | Thresholds from law-firm summaries [53](https://www.dwt.com/blogs/privacy--security-law-blog/2026/03/oklahoma-privacy-law-sb-546)[54](https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20260327-oklahoma-enacts-nations-twentieth-state-comprehensive-privacy-law). Not legal advice | The demo collects data at scale, or identifies people |

## Open checks (smallest next steps)

1. On the demo Mac, run the helper → OSC → Unreal loop and measure glass-to-glass latency with an on-screen timer filmed at 120 fps or more [19](https://transitiverobotics.com/blog/webrtc-latency-breakdown/)[20](https://forums.developer.nvidia.com/t/minimizing-video-latency-between-camera-and-program-memory/245890).
2. Compare Vision and pinned MediaPipe at 30 and 60 fps, under venue-like light, for 30 minutes, logging fps and thermal pressure.
3. Confirm Reactions and Game Mode behavior with the final signed build.
4. `[ask Sam]` UE version, projector model, demo date and venue, player count, and whether surface mapping is required.

## Research receipt

- Run ID: webcam-ue-mac-r1
- Skill file hash: unavailable
- Question category: technical decision, hardware/software capability, latency, privacy policy
- Research date: 2026-12-21
- Source-access gaps: Epic tech blog and bug tracker (403), ACM and Springer latency papers, Illinois BIPA (TLS error), Texas CUBI, ICO, Smithsonian, Ultraleap; Apple HTML docs were read through Apple's DocC JSON
- Unresolved checks: see Open checks

## Sources

The full numbered log with URLs, dates, access status, and per-link contribution is in [sources.md](sources.md).
