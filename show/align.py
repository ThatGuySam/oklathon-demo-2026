"""Alignment pictures for corner-pinning the wall videos.

python show/align.py OUT_DIR

White lines belong on the concrete stems, orange boxes on the windows and door,
and the green line on the underside of the canopy beams.
"""
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geometry as g  # noqa: E402


def picture(side, w, h):
    length = g.SIDE if side else g.FRONT
    im = np.zeros((h * 2, w * 2, 3), np.uint8)

    def px(x, z):
        return int(round(x / length * (w * 2 - 1))), int(round((1 - z / g.CANVAS_H) * (h * 2 - 1)))

    for i, x in enumerate(g.stems(g.SIDE_PANELS if side else g.FRONT_PANELS)):
        cv2.line(im, px(x, 0), px(x, g.BEAM_BOTTOM), (255, 255, 255), 6)
        cv2.putText(im, str(i + 1), (px(x, 0)[0] - 16, px(x, 3.2)[1]), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (255, 255, 255), 3, cv2.LINE_AA)
    for a, b, lo, hi, _ in g.openings(side):
        cv2.rectangle(im, px(a, hi), px(b, lo), (40, 150, 255), 8)
    cv2.line(im, px(0, g.BEAM_BOTTOM), px(length, g.BEAM_BOTTOM), (80, 255, 80), 6)
    cv2.rectangle(im, (4, 4), (w * 2 - 5, h * 2 - 5), (255, 255, 0), 8)
    return cv2.resize(im, (w, h), interpolation=cv2.INTER_AREA)


os.makedirs(sys.argv[1], exist_ok=True)
for name, side, size in (("align-front-1080p-cornerpin", False, (1920, 1080)), ("align-front", False, g.FRONT_PX), ("align-side", True, g.SIDE_PX)):
    cv2.imwrite(os.path.join(sys.argv[1], f"starspace46-{name}.png"), picture(side, *size))
