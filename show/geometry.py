"""StarSpace46 dimensions shared by the wall visual and the 3D render. Metres.

Recovered from one public exterior photo with a least-squares camera solve that
assumes standard 8 ft (2.4384 m) double-tee panels. Nothing here is a site
survey. SIDE_PANELS is a guess: the photo cuts the side wall off after 14 stems.
"""

PANEL = 2.4384
PITCH = PANEL / 2                 # two stems per panel
FRONT_PANELS = 12
SIDE_PANELS = 8
FRONT = FRONT_PANELS * PANEL      # 29.26
SIDE = SIDE_PANELS * PANEL        # 19.51

BEAM_BOTTOM = 7.09                # underside of the canopy beams
SOFFIT = 7.60
ROOF = 7.82
CANOPY = 2.30                     # how far the beams reach over the pavement
STEM_DEPTH = 0.22
STEM_FRONT = 0.075                # half widths
STEM_ROOT = 0.105

# The projected canvas starts at the pavement and ends where the roof edge
# appears from the front projector. 3.5:1 on the front, 7:3 on the side.
CANVAS_H = FRONT / 3.5            # 8.36
FRONT_PX = (3360, 960)
SIDE_PX = (2240, 960)

# Bay 0 is the half bay at the left corner. Odd bays sit inside a panel,
# even bays straddle a panel joint.
LOWER = (0.43, 2.61)
UPPER = (3.85, 6.46)
DOOR = (0.0, 2.75)
FRONT_UPPER = (1, 9, 15, 19, 23)
FRONT_LOWER = (1, 4, 6, 8, 10, 15, 19, 23)
FRONT_DOOR = 13
SIDE_UPPER = (2, 4)

FPS = 30
SECONDS = 32
FRAMES = FPS * SECONDS


def stems(panels):
    return [(i + 0.5) * PITCH for i in range(panels * 2)]


def bay(index, panels):
    """Clear opening of a bay between stem roots."""
    length = panels * PANEL
    left = 0.0 if index == 0 else (index - 0.5) * PITCH + STEM_ROOT
    right = length if index == panels * 2 else (index + 0.5) * PITCH - STEM_ROOT
    return left, right


def openings(side=False):
    """(left, right, bottom, top, kind) for every window and the door."""
    if side:
        return [(*bay(b, SIDE_PANELS), *UPPER, "window") for b in SIDE_UPPER]
    out = [(*bay(b, FRONT_PANELS), *UPPER, "window") for b in FRONT_UPPER]
    out += [(*bay(b, FRONT_PANELS), *LOWER, "window") for b in FRONT_LOWER]
    out.append((*bay(FRONT_DOOR, FRONT_PANELS), *DOOR, "door"))
    return out
