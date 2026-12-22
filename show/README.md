# StarSpace46 projection show

- `Tease:` A 32-second ocean show and a 3D preview of it on the building.
- `Lede:` One script draws the flat wall video. Another shines that same video at a Blender model of StarSpace46.
- `Why it matters:` The preview uses the real file as its light source, so problems on the wall show up before the venue visit.
- `Go deeper:` [Geometry and its limits](geometry.py), [artwork prompts and defects](assets/PROVENANCE.md).

This path runs headless on Linux with Blender and an NVIDIA card. It does not replace the Unreal app, which runs on a Mac.

## Files it makes

They land in `Saved/Show/final`, which Git ignores.

| File | Use |
|---|---|
| `starspace46-3d-projection.mp4` | 1920x1080 render of the building with the show projected on it |
| `starspace46-wall-front.mp4` | 3360x960 visual for the front wall, in true proportion |
| `starspace46-wall-front-1080p-cornerpin.mp4` | The same picture squeezed to fill 1920x1080. Open this one in the StarSpace app with **V** |
| `starspace46-wall-side.mp4` | 2240x960 continuation for the side wall, if there is a second projector |
| `starspace46-align-*.png` | Still pictures for lining up the corners |

The videos are 30 fps, 32 seconds and silent. The wall videos start and end on black, so they loop. The 3D render opens and closes on the building's canopy lamps, with the camera in a different place.

## Put it on the wall

1. Show `starspace46-align-front-1080p-cornerpin.png` full screen in the mapping tool.
2. Drag the bottom two corners to where the front wall meets the pavement, at each end.
3. Move the top two corners until every white line runs up a concrete stem and every orange box sits on a window. The green line should touch the underside of the canopy beams.
4. Swap the picture for the corner-pin video without moving the corners.

Do not pin the top corners to the ends of the canopy. It sticks out toward the projector, so its ends look about a metre wider than the wall on each side and the picture would fan out.

Glass does not hold a projected picture, so the windows stay dark. The whale's face, the star and the name are placed clear of them.

## Rebuild

Needs Blender 4.5 LTS, FFmpeg and Python 3.12 with `numpy`, `opencv-python-headless` and `moderngl`.

```sh
python show/visual.py --out Saved/Show/visual --video
python show/check_visual.py Saved/Show/visual
blender -b -P show/building.py -- --visual Saved/Show/visual --out Saved/Show/render
show/deliver.sh Saved/Show
```

The 3D render skips frames that already exist, so it can be stopped and restarted. Use `--start` and `--end` to split it.

## What is measured and what is not

The front was solved from one [public photo](https://coworking.com/visa/visa-listing/starspace46) by assuming standard 8-foot concrete panels. Forty-two points fit with a 2.6 pixel RMS error on a 3264 pixel wide image, and a render from the solved camera lines up with the photo.

| | Estimate |
|---|---|
| Front wall | 29.3 m wide, 12 panels, 24 stems |
| Underside of the canopy beams | 7.1 m |
| Roof edge | 7.8 m |
| Canopy depth | 2.3 m |
| Side wall | 19.5 m. **A guess.** The photo cuts it off |

These differ from `StarBuilding.cpp`, which uses a 9 m wall, a 1.65 m canopy, most windows one bay further left, and two more upper windows near the left end that the public photo does not show. Check the windows and measure the front wall on site before trusting either.

The simulated projectors sit 30 m from the front and 24 m from the side, 2 m up. Their brightness is set for a good picture, not from a real projector's lumens. The render says nothing about whether a given projector is bright enough.
