# Body tracking tests

- `Tease:` How well StarSpace Studio follows people, measured on real footage.
- `Lede:` One person alone is followed well. The first person can lose their place when people overlap.
- `Why it matters:` Kids will bunch up, so plan a clear spot for one player at a time.
- `Go deeper:` [Webcam research](../research/webcam/memo.md).

What was tested on 2026-12-22, how, and what does not work yet. Machine: 4-core Intel i5-6600K, GeForce GTX 1070, headless Chromium on Linux. Other jobs were running at the same time, so treat the speeds as low estimates.

## Model files

`bun scripts/fetch-models.ts` puts the pose model and MediaPipe's wasm files in `public/tracking/`. They are not in Git. Every file must match `scripts/tracking-files.json`.

- **Model:** `pose_landmarker_full`, float16, version 1, from `storage.googleapis.com/mediapipe-models`. A second download had the same SHA-256.
- **Wasm:** from `@mediapipe/tasks-vision` 1.4.0, published 2026-12-11. The npm tarball matched the registry's integrity value, and its four wasm files matched the pinned values.

## Offline and privacy

The browser ran with every outside address blocked, and tracking worked.

**MediaPipe reports usage to Google.** Its README says so. We saw the request to `odml.pa.googleapis.com` in the browser's network log. Version 1.4.0 has no documented switch, so `engine.ts` answers that address locally. A 75-second run then made no such request. A test fails if a new package version reports to another address.

## Test clips

The clips stay out of the repository. All are from Wikimedia Commons.

| Clip | Shows | Author | Licence |
|---|---|---|---|
| [Diagonal crosswalk, Yonge and Dundas](https://commons.wikimedia.org/wiki/File:DiagonalCrosswalkYongeDundas.webm) | Many people crossing | Raysonho @ Open Grid Scheduler / Grid Engine | CC0 |
| [Jumping jacks](https://commons.wikimedia.org/wiki/File:Jumping_Jacks-GcfADxQr0kI.webm) | One person, arms up and jumping | Paul Sandburg Fitness | CC BY 3.0 |
| [Lindy Hop at Mobtown Ballroom](https://commons.wikimedia.org/wiki/File:Lindy_Hop_dancing_at_Mobtown_Ballroom,_October_2024.webm) | A dim, crowded dance floor | Sdkb | CC BY-SA 4.0 |

For wall mode, the person from the jumping jacks clip was cut out and placed in front of a night render of the building, with the show playing on the wall. So those tests use real body movement in a made-up scene. **Nothing has been tested with a real camera at the building.**

## Results

**Characters.** All four were drawn in six poses on dark blue and bright cyan, at 130 and 60 pixels tall, and looked at. Three things were redrawn: raised arms no longer hide behind the head, the star has longer arms and legs, and a body seen from one side stands straight. In the fish, raised hands still touch its crest.

**One person.** Jumping jacks kept one id through a 75-second run. That run came before the last changes to matching. A 12-second run with the final code also kept one id.

**Two or more people crossing in front of the wall.** Three identical figures meet at one spot. Each scene ran three times with the final code. "Right" means the cartoon stayed on the first person with the same id.

| Scene | Right |
|---|---|
| Adults | 3 of 3 |
| Child-sized figures | 2 of 3 |
| Adults, with moving cartoons on the wall | 1 of 3. One run moved to another person, one changed id |
| Very dark figures | 0 of 3 |

**So the first-person lock is not reliable when people overlap.** The very dark figures were lost before they met anyone, so people in front of the wall need some light on them. The figures wear the same clothes and move alike, which is harder than real life. We have not measured how much. Someone hidden for more than about 3 seconds loses their place by design.

**Real crowds.** The street and dance floor clips changed person several times, and some skeletons were wrong. Use a clear area, with whole bodies in view.

**Guard against the picture.** With the show, four moving cartoons, or cartoons plus a wet-ground reflection, the tracker reported no false people in 32 seconds each. Earlier versions reported one with cartoons, and one with cartoons and a reflection. The model itself still sees a body in the picture now and then: 0 to 2 of 256 looks passed the ground check in the last run. Wrong corners weaken this. With corners 2 and 4 percent too high, 9 and 6 of 256 looks passed, though a 32-second tracker run at each still reported nobody.

**Finding the wall corners.** 24 random synthetic views with noise, dark windows, uneven light and wet ground: median error 1.2 pixels in a 1280-wide picture, worst 4.6, none refused. No real photo was tried.

## Speed

Median time for one detection on a 1920 by 1080 clip.

| | One person | Up to three people |
|---|---|---|
| GTX 1070 | 14 ms | 22 ms |
| Intel HD 530 | 28 ms | 54 ms |
| Processor only | 226 ms | 178 ms, on a 960-wide picture |

The processor figures come from a busy machine. The live tracker ran at about 14 to 29 pictures a second on the GTX 1070, about 7 to 16 on the Intel graphics and about 3 on the processor. Three a second is too slow for dancing. Without WebGL 2 the tracker stops with a clear message.

**Delay is not settled.** The last measurement gave 30 ms from a shown frame to its joints. Two earlier ones gave less than one detection takes, so they were wrong, and the skeleton is visibly behind fast arms in the test pictures. Measure it with a real camera and projector.

## Check it yourself

**The test bench is not in this repository.** It was a page, a run script and hand-made clips on one computer. So the tables above are a record of what was seen, and they cannot be repeated from these files.

What you can run, from `studio/`:

- `bun test src/tracking` covers wall corners, following one person, the reporting block, and what happens when a camera is missing, unplugged or busy.
- `bun scripts/fetch-models.ts`, then `bun run dev`, opens the app in a browser with body tracking. Turn on **Follow a person with a camera** and walk in front of it.

Test again with the real camera and lighting before relying on these figures.
