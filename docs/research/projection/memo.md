# Projection mapping with Unreal Engine: macOS vs Windows, warping, single-projector demo

- `Tease:` On a Mac, Unreal renders and a separate mapping app warps. nDisplay is out.
- `Lede:` For a one-projector demo, send a flat Unreal frame over Syphon to a Mac mapper. Keep a window-capture route and a plain no-warp setup as fallbacks.
- `Why it matters:` The operator needs a repeatable setup at the venue, with no dependence on Windows-only tools.
- `Go deeper:` [Inspect the source log](sources.md).

Date: 2026-12-21. Status: final (pass 10). Sources: 104 distinct links read (97 read, 7 partial). The numbered log, with access status and per-link contribution, is in [sources.md](sources.md). Bracketed numbers like [8](https://github.com/cariasmatico/UE5-Syphon) refer to rows in that log.

## Scope

- Can Unreal Engine (UE 5.x) do projection mapping on macOS, and how does that compare with Windows?
- How do we warp and calibrate the image (corner pin, mesh warp, MPCDI, camera-based, 3D point-pick)?
- What is the most practical single-projector setup for an in-person demo, and what is the fallback?

Out of scope: multi-projector blending, LED volumes and ICVFX, buying decisions.

The first experiment assumes a single projector. Its model and the surface geometry remain open.

## Short answer

Epic does not list macOS as a supported nDisplay platform [1](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndisplay-overview-for-unreal-engine)[7](https://forums.unrealengine.com/t/is-ndisplay-supposed-to-work-on-mac/125300). Render a flat, projector-resolution frame in Unreal and send it over Syphon with the SyphonLink plugin [8](https://github.com/cariasmatico/UE5-Syphon). On the same Mac, corner-pin or mesh-warp it in MadMapper or Millumin [27](https://docs.madmapper.com/madmapper/6/13.-setup-and-installation/requirements)[58](https://help.millumin.com/docs/playback/mapping/). If the plugin fails, capture the game window into Syphon instead [77](https://www.sigmasix.ch/apps/syphoner/)[78](https://github.com/Xylopyrographer/SyphonPub).

Next steps:
1. Test SyphonLink into MadMapper with a corner pin on the demo Mac.
2. Run webcam tracking outside Unreal and send it in over OSC [51](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[80](https://dev.epicgames.com/documentation/en-us/unreal-engine/osc-plugin-overview-for-unreal-engine).

SyphonLink documents UE 5.6 and 5.7 [8](https://github.com/cariasmatico/UE5-Syphon). Test compatibility before choosing a newer engine for the demo. A flat wall may only need fullscreen output.

## What the evidence says

### macOS vs Windows

| Capability | macOS | Windows | Sources |
|---|---|---|---|
| nDisplay (built-in warp/blend, mesh, MPCDI, EasyBlend, VIOSO) | Not supported. The plugin enables but its UI never appears. | Full. Linux preliminary. | [1](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndisplay-overview-for-unreal-engine)[2](https://dev.epicgames.com/documentation/en-us/unreal-engine/projection-policies-in-ndisplay-in-unreal-engine)[5](https://forums.unrealengine.com/t/ndisplay-for-mac-os/1655444)[6](https://forums.unrealengine.com/t/ndisplay-on-apple-m3-metal/1629949)[7](https://forums.unrealengine.com/t/is-ndisplay-supposed-to-work-on-mac/125300)[104](https://unrealcontainers.com/docs/use-cases/multi-display-output) |
| GPU texture sharing out of UE | Syphon only via the community SyphonLink (UE 5.6/5.7, no tagged release, one server, PIE/packaged only) | Spout: several maintained plugins (UE 5.2–5.9, DX12) | [8](https://github.com/cariasmatico/UE5-Syphon)[9](https://forums.unrealengine.com/t/syphon-unreal/2581109)[19](https://github.com/Yoshie026/UE5-Syphon)[42](https://github.com/GPUbrainStorm/UE5_Spout2_DX12)[43](https://github.com/kessoning/Spout-UE5/releases/tag/v1.1.0)[92](https://forums.unrealengine.com/t/spout-plugin-for-unreal-engine-5-with-directx-12-and-editor-workflow-support/2706365)[93](https://forums.unrealengine.com/t/plugin-open-source-spout-integration-for-unreal-engine-ue-5-5/2687366)[83](https://spout.zeal.co/) |
| NDI out of UE | Official NDI UE SDK is Windows-only. Epic NDI Media is Experimental with Mac support undocumented. | Official SDK 3.8 (UE 5.1–5.6) | [14](https://docs.ndi.video/all/faq/sdk/can-i-use-the-unreal-sdk-on-mac)[15](https://docs.ndi.video/all/developing-with-ndi/utilities/unreal-engine-sdk/release-notes)[20](https://dev.epicgames.com/documentation/unreal-engine/API/PluginIndex/NDIMedia)[21](https://unrealdirective.com/resources/engine-plugins/ndimedia/) |
| TouchEngine-UE (run TD inside UE) | Not supported | Win64 + DX12 only | [44](https://github.com/TouchDesigner/TouchEngine-UE)[45](https://forum.derivative.ca/t/solved-touchengine-unreal-engine-5-6-mac-m1-not-working/738526)[50](https://docs.derivative.ca/TouchEngine-UE_Unreal_Engine_Plugin) |
| Media servers with a UE link (LightAct, disguise, PIXERA) | None | Yes | [62](https://lightact.com/projection-of-unreal-engines-content-with-lightact-3-6-0/)[63](https://projection-mapping.org/software/)[64](https://docs.lightact.com/real-time-content-playback/unreal-engine-integration-overview/texture-sharing/projector2ucam)[65](https://github.com/disguise-one/RenderStream) |
| Webcam via UE Media Framework | Broken or unreliable: no devices or no video track (5.3/5.4), permission never prompted | Supported (WMF) | [22](https://forums.unrealengine.com/t/unreal-not-seeing-capture-card-macos/487817)[23](https://dev.epicgames.com/documentation/en-us/unreal-engine/playing-live-video-captures-in-unreal-engine)[51](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[52](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683) |
| Fullscreen on a chosen monitor | Freeze reports in Shipping builds (5.2), fixed only by an engine source patch | Works | [53](https://forums.unrealengine.com/t/unreal-engine-crashing-on-macos-when-applying-fullscreen-to-a-monitor/2051234)[55](https://forums.unrealengine.com/t/how-to-select-on-which-monitor-to-display-the-game/110390) |
| UE editor itself | Native Apple Silicon since 5.2. M2+ for Nanite (beta). macOS 14.5+, Xcode 26.x. | Reference platform | [3](https://dev.epicgames.com/documentation/en-us/unreal-engine/macos-development-requirements-for-unreal-engine)[74](https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-5.2-release-notes?application_version=5.2) |

The Windows advantage is real but sized for clusters. Even there, practitioners report weeks lost to nDisplay setup [99](https://forums.unrealengine.com/t/struggling-with-ndisplay-and-poor-documentation/2597094), and media-server round trips add "a few frames of latency" [62](https://lightact.com/projection-of-unreal-engines-content-with-lightact-3-6-0/). For one projector, that advantage buys little.

### Warping and calibration options, from cheapest to most work

1. **Physical placement and optical lens shift.** No software. Digital keystone discards pixels and brightness, cramming 800 px of data into 640 px on some lines [46](https://www.projectorcentral.com/Understanding-Lens-Offset-and-Lens-Shift.htm)[47](https://www.projectorreviews.com/articles-guides/the-advantages-of-variable-lens-shift-in-placing-your-home-theater-projector/). Throw distance = ratio × width, and H and V lens shift trade against each other [70](https://phasevoid.com/guides/projection-mapping/)[96](https://www.tekscene.com/tools/projector-throw-calculator).
2. **Four-corner pin (homography).** Fixes perspective on one flat face. It must be a true homography, not a bilinear quad, and the corners must stay convex [34](https://fh-potsdam.github.io/doing-projection-mapping/processing-keystone/)[35](https://www.uselux.app/devlog/projection-mapping/)[38](https://forum.processing.org/one/topic/compensating-for-keystone-distortion-or-creating-some-kind-of-homography-routine.html)[70](https://phasevoid.com/guides/projection-mapping/). Available in every Mac mapper: MadMapper, Millumin, Resolume Arena only, and TD Kantan [26](https://resolume.com/support/en/output-transformation)[25](https://docs.derivative.ca/Palette:kantanMapper)[58](https://help.millumin.com/docs/playback/mapping/).
3. **Mesh or bezier warp.** For curved or bent surfaces. Grids of 8–32 points [35](https://www.uselux.app/devlog/projection-mapping/). Millumin staff suggest a 2×1 bezier grid for a curved wall [59](https://forum.millumin.com/discussion/1156/map-a-curved-screen).
4. **3D point-pick calibration.** Model the scene and drag at least 6 (better 8–12) projected points onto real corners. This solves the projector's pose and lens (10–11 DOF) [41](https://cdm.link/projector-and-camera-a-little-closer-new-magical-mapping-tools-3d-scanning-and-more/)[48](https://github.com/YCAMInterlab/ProCamToolkit/wiki/mapamok-(English)[49](https://github.com/alexdmiller/shape-mapper)[71](https://beta.vvvv.org/contributions/tutorials/vvvv-tutorials-mapping-3d/index.html)[86](https://www.merl.com/publications/docs/TR2001-21.pdf). Tools: TD camSchnappr [29](https://forum.derivative.ca/t/3d-projection-mapping-something-more-comprehensible/154291), vvvv [71](https://beta.vvvv.org/contributions/tutorials/vvvv-tutorials-mapping-3d/index.html), mapamok [48](https://github.com/YCAMInterlab/ProCamToolkit/wiki/mapamok-(English). In Unreal you would set this as a custom projection matrix on the camera [33](https://forums.unrealengine.com/t/plane-reprojection-in-post-process-using-homography-matrix/365766). This is the right method for a box or prop face set, but it needs model-building time.
5. **Camera-scan calibration.** MadMapper Space Scanner turns projector and camera into a 2D scan used as an alignment background. It takes a few minutes and works best with a camera at higher resolution than the projector; the demo version is limited [28](https://madmapper.com/madmapper/faq)[56](https://madmapper.com/files/13-Space%20Scanner%20Guide-1.pdf)[57](https://github.com/LucieMrc/MadMapper_SpatialScanner). Gray-code procam calibration (OpenCV, sltk) is research-grade and overkill here [37](https://github.com/kamino410/procam-calibration)[39](https://github.com/opencv/opencv_contrib/blob/master/modules/structured_light/samples/projectorcalibration.cpp)[75](https://github.com/jhdewitt/sltk).
6. **MPCDI, EasyBlend, VIOSO files.** These are multi-projector interchange formats consumed by nDisplay or TD [2](https://dev.epicgames.com/documentation/en-us/unreal-engine/projection-policies-in-ndisplay-in-unreal-engine)[10](https://knowledgebase.scalabledisplay.com/en_US/third-party-integration-Guides/unreal-engine-5-quickstart-guide)[87](https://vesa.org/featured-articles/vesa-updates-multiple-projection-common-data-interchange-mpcdi-standard-to-include-new-color-correction-parameters/)[88](https://derivative.ca/UserGuide/MPCDI)[91](https://newsandviews.dataton.com/what-is-mpcdi). Irrelevant for one Mac projector.

### In-engine warp on a Mac (no second app)

This is possible: a post-process material that remaps ScreenPosition ViewportUV through an inverse homography, or a Scene Capture onto a warped mesh [32](https://forums.unrealengine.com/t/instead-of-display/2744591)[36](https://dev.epicgames.com/documentation/en-us/unreal-engine/post-process-materials-in-unreal-engine). Practitioners call it fine for one projector only [32](https://forums.unrealengine.com/t/instead-of-display/2744591). It costs build time for a corner-drag UI and save/load, and it inherits the Mac fullscreen-on-monitor risk [53](https://forums.unrealengine.com/t/unreal-engine-crashing-on-macos-when-applying-fullscreen-to-a-monitor/2051234)[55](https://forums.unrealengine.com/t/how-to-select-on-which-monitor-to-display-the-game/110390). *Inference:* it has the lowest latency, but this demo is better served by a mature mapper UI unless latency proves to be a problem.

### Mac mappers that take Syphon

- **MadMapper.** Native Apple Silicon, macOS 11+. The demo watermarks output and cannot save, so a license or rental is needed for the show [27](https://docs.madmapper.com/madmapper/6/13.-setup-and-installation/requirements)[28](https://madmapper.com/madmapper/faq).
- **Millumin.** Mac-only, with corner, grid, and bezier warp plus masks [58](https://help.millumin.com/docs/playback/mapping/)[63](https://projection-mapping.org/software/). The aggregator lists a 7-day rental.
- **Resolume.** Warping requires Arena [26](https://resolume.com/support/en/output-transformation)[31](https://resolume.com/support/en/advanced-output).
- **TouchDesigner kantanMapper.** Non-Commercial is capped at 1280×1280 and is unpaid use only [25](https://docs.derivative.ca/Palette:kantanMapper)[85](https://derivative.ca/UserGuide/Licensing).
- Excluded as show defaults: MapMap 1.0 beta (Nov 2026) [60](https://mapmapteam.github.io/en/download/), VPT 8 (frozen since 2018) [61](https://projection-mapping.org/vpt/), QUADmapper, penumbra, prism-mapper, and the OBS plugin (new, missing features, or unproven on Mac) [98](https://github.com/alexanderalber/penumbra)[100](https://github.com/Fiavaion/QUADmapper)[102](https://github.com/pkmnct/obs-projection-mapping)[103](https://github.com/LoneForgeTechnologies/prism-mapper).

### Practitioner patterns

- The usual Mac path is to render flat to Syphon or NDI and map in MadMapper, Resolume, or TD. Otherwise put one Windows box in the rack [12](https://forums.unrealengine.com/t/projection-mapping-with-ue4/34780)[13](https://forum.garagecube.com/viewtopic.php?f=29&t=9552)[32](https://forums.unrealengine.com/t/instead-of-display/2744591).
- MadMapper is the commonly recommended entry point. TD is for custom work [72](https://news.ycombinator.com/item?id=30248174).
- Projected content looks wrong with view-dependent effects (reflections, volumetrics, particles) [64](https://docs.lightact.com/real-time-content-playback/unreal-engine-integration-overview/texture-sharing/projector2ucam). Avoid surfaces more than about 60° off the projector axis [86](https://www.merl.com/publications/docs/TR2001-21.pdf).
- Ambient light is the usual enemy [73](https://news.ycombinator.com/item?id=50029487). Budget about 60 lm/ft² in a lit room; a 100" image then needs more than 1,600 calibrated lumens, and rated lumens are roughly double calibrated [81](https://www.projectorcentral.com/How-Bright-Should-Your-Projector-Be.htm).
- Projector lag: aim for under 66 ms added. Game mode typically gives 24–50 ms, and frame interpolation can add over 100 ms [94](https://www.projectorcentral.com/projector-input-lag.htm).

### Disagreements and gaps

- Older posts (2015–2022) and one 2025 article say "no Syphon for UE." SyphonLink (2026) changes that, but it has no tagged release and was tested only on UE 5.6/5.7 [8](https://github.com/cariasmatico/UE5-Syphon)[9](https://forums.unrealengine.com/t/syphon-unreal/2581109)[13](https://forum.garagecube.com/viewtopic.php?f=29&t=9552). *Unverified on our hardware.*
- Epic's NDI Media plugin may or may not work on Mac. The docs are silent [20](https://dev.epicgames.com/documentation/unreal-engine/API/PluginIndex/NDIMedia)[21](https://unrealdirective.com/resources/engine-plugins/ndimedia/). *Unknown.* The smallest check is to enable it on the demo Mac and look for NDIMediaOutput.
- "Use Less CPU when in Background" fixed background fps drops on 4.27 but not for two 5.2 users [89](https://forums.unrealengine.com/t/how-to-keep-the-viewport-fps-from-dropping-when-the-unreal-engine-is-in-an-inactive-window/642308). This matters when the mapper app has focus, so test it in a packaged build.
- penumbra's Mac preview is claimed by an aggregator but not by its repo [63](https://projection-mapping.org/software/)[98](https://github.com/alexanderalber/penumbra).

## What works (recommendation)

**Primary path (Mac, one projector):**
1. Unreal renders one CineCamera at the projector's native resolution, usually 1920×1080. Don't let the game window double the size under Retina scaling [77](https://www.sigmasix.ch/apps/syphoner/).
2. SyphonLink publishes the frame as a Syphon server in "Scene Capture" mode at a fixed resolution, from a packaged build [8](https://github.com/cariasmatico/UE5-Syphon).
3. MadMapper or Millumin receives it on the same Mac, applies a corner pin (flat face) or bezier/mesh warp (curve), and adds masks. The mapper alone owns the projector output, fullscreen [27](https://docs.madmapper.com/madmapper/6/13.-setup-and-installation/requirements)[58](https://help.millumin.com/docs/playback/mapping/).
4. Webcam: run tracking in a separate Mac process (for example MediaPipe Hand Landmarker in Python or Swift) and send results to UE's built-in OSC server [80](https://dev.epicgames.com/documentation/en-us/unreal-engine/osc-plugin-overview-for-unreal-engine)[97](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker). *Inference:* this avoids reported Mac capture failures [51](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[52](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683) at the cost of one more process.

**Fallback ladder.** Pre-stage each rung:
- **A. Plugin fails to build or crashes.** Run UE windowed and capture the window with Syphoner (paid; trial watermarks) or SyphonPub (free, MIT) into the same mapper [77](https://www.sigmasix.ch/apps/syphoner/)[78](https://github.com/Xylopyrographer/SyphonPub). NDI Scan Converter also works [79](https://docs.ndi.video/all/using-ndi/ndi-tools/ndi-tools-for-mac/scan-converter).
- **B. Mapper or license fails.** Use the in-engine corner-pin post-process material, prepared in advance, with UE fullscreen on the projector [32](https://forums.unrealengine.com/t/instead-of-display/2744591)[36](https://dev.epicgames.com/documentation/en-us/unreal-engine/post-process-materials-in-unreal-engine).
- **C. Warp fails entirely.** Square up the projector physically using lens shift, then project an unwarped rectangle onto a flat wall or screen. Use digital keystone only as a last resort [46](https://www.projectorcentral.com/Understanding-Lens-Offset-and-Lens-Shift.htm)[47](https://www.projectorreviews.com/articles-guides/the-advantages-of-variable-lens-shift-in-placing-your-home-theater-projector/).
- **D. If a Windows PC with an NVIDIA GPU is available:** Spout to any mapper, or nDisplay's mesh policy [2](https://dev.epicgames.com/documentation/en-us/unreal-engine/projection-policies-in-ndisplay-in-unreal-engine)[11](https://forums.unrealengine.com/t/ndisplay-assign-warp-mesh-to-viewport/466573)[42](https://github.com/GPUbrainStorm/UE5_Spout2_DX12)[43](https://github.com/kessoning/Spout-UE5/releases/tag/v1.1.0). Don't plan on it.

**Hardware checklist:**
- A base M3 MacBook Pro drives one external display with the lid open. The projector on HDMI plus the built-in screen for the operator is enough. An M3 Pro or Max is needed only for a separate operator monitor as well [66](https://support.apple.com/en-us/117736)[67](https://support.apple.com/en-us/117735). Check the actual Mac's tech specs [40](https://support.apple.com/en-us/101571)[101](https://support.apple.com/guide/mac-help/connect-an-external-display-mchl7c7ebe08/mac).
- Use a short-throw projector with lens shift and a Game mode. Mount it near the surface so players don't cast shadows [95](https://epson.com/projector-guide-how-to-buy-a-projector-throw-distance-and-positioning)[46](https://www.projectorcentral.com/Understanding-Lens-Offset-and-Lens-Shift.htm)[94](https://www.projectorcentral.com/projector-input-lag.htm).
- Use enough lumens for the room [81](https://www.projectorcentral.com/How-Bright-Should-Your-Projector-Be.htm). Warm the projector up 30 minutes before final alignment, lock the mount, tape the floor marks, save dated calibrations, and re-check with a grid test pattern before each session [90](https://aetherimmersive.com/blog/projector-edge-blending-and-warping/).

## What to avoid

- Planning around nDisplay, TouchEngine-UE, LightAct, disguise, or the official NDI UE SDK on a Mac. All are Windows-only or unsupported [1](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndisplay-overview-for-unreal-engine)[14](https://docs.ndi.video/all/faq/sdk/can-i-use-the-unreal-sdk-on-mac)[44](https://github.com/TouchDesigner/TouchEngine-UE)[62](https://lightact.com/projection-of-unreal-engines-content-with-lightact-3-6-0/)[65](https://github.com/disguise-one/RenderStream).
- Relying on UE's Media Player webcam capture on macOS [51](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[52](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683).
- Exclusive fullscreen on a non-primary monitor in a Shipping build on Mac without testing it [53](https://forums.unrealengine.com/t/unreal-engine-crashing-on-macos-when-applying-fullscreen-to-a-monitor/2051234).
- Demo or watermarked mapper builds at the show [28](https://madmapper.com/madmapper/faq)[77](https://www.sigmasix.ch/apps/syphoner/).
- Heavy digital keystone and frame interpolation [46](https://www.projectorcentral.com/Understanding-Lens-Offset-and-Lens-Shift.htm)[94](https://www.projectorcentral.com/projector-input-lag.htm).
- Calibrating a cold projector, or calibrating once and never re-checking [90](https://aetherimmersive.com/blog/projector-edge-blending-and-warping/).

## Claim checks

| Claim | Observation and scope | Inference to us | Would change if |
|---|---|---|---|
| nDisplay unusable on Mac | Epic lists Windows and Linux only. Mac users 2019–2026 see no UI [1](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndisplay-overview-for-unreal-engine)[5](https://forums.unrealengine.com/t/ndisplay-for-mac-os/1655444)[7](https://forums.unrealengine.com/t/is-ndisplay-supposed-to-work-on-mac/125300) | Rule it out | Epic adds Mac to the nDisplay docs |
| Syphon out of UE is feasible | One MIT plugin, tested on UE 5.6/5.7 and M5, no release tag [8](https://github.com/cariasmatico/UE5-Syphon)[19](https://github.com/Yoshie026/UE5-Syphon) | Primary path, pending our own build test | It fails on our UE version or Mac, in which case use fallback A |
| Window capture is a safe fallback | Syphoner and SyphonPub use ScreenCaptureKit, macOS 14.6+ [77](https://www.sigmasix.ch/apps/syphoner/)[78](https://github.com/Xylopyrographer/SyphonPub) | Adds a frame or so of latency (inference) | The latency is visibly bad, in which case use fallback B |
| UE webcam on Mac is unreliable | Forum reports for 5.3/5.4, unsolved through 2025 [51](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[52](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683) | Track outside UE and send over OSC | A current UE version lists the FaceTime camera with video in a packaged, signed build |

## Research receipt

- Run ID: `proj-ue-mac-20261221-a`
- Skill: sams-deep-research and sams-research (file hashes unavailable)
- Category: technical capability plus practitioner experience
- Research date: 2026-12-21
- Access gaps: 21 links not counted (JS-only Epic pages, SSO or paywalls for VIOSO, Springer, and RTINGS, 403s and 404s). Listed in sources.md.
- Unresolved checks: SyphonLink build on the demo Mac's UE version; Epic NDI Media on macOS; background fps when the mapper has focus; the venue, surface, and projector model still need confirmation.
