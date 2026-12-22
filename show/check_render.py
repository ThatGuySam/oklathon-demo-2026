"""Look for missing frames, jumps and flicker in the 3D render.

Flicker is judged on dark ground and sky, away from the projected picture, as
frame-to-frame change that reverses on the next frame.
"""
import os
import sys

import cv2
import numpy as np

root = sys.argv[1]
have = {int(f[:5]) for f in os.listdir(root) if len(f) == 9 and f.endswith(".png")}
ids = sorted(have)
print("frames", len(ids), "range", ids[0], ids[-1], "missing", [i for i in range(ids[0], ids[-1] + 1) if i not in have][:10])
prev = prev2 = None
steps, flick, means = [], [], []
for i in ids:
    im = cv2.imread(os.path.join(root, f"{i:05d}.png"))
    if im is None or im.shape != (1080, 1920, 3):
        sys.exit(f"Bad frame {i}")
    s = cv2.resize(im, (240, 135), interpolation=cv2.INTER_AREA).astype(np.float32)
    means.append(float(s.mean()))
    if prev is not None:
        steps.append(float(np.abs(s - prev).mean()))
    if prev2 is not None:
        flick.append(float(np.abs(prev - (s + prev2) / 2)[95:].mean()))
    prev2, prev = prev, s
steps, flick = np.array(steps), np.array(flick)
near = np.array([np.median(steps[max(0, k - 5):k + 6]) for k in range(len(steps))])
print("jumps", [(ids[k + 1], round(float(steps[k]), 2), round(float(near[k]), 2)) for k in range(len(steps)) if steps[k] > 2.5 * near[k] + 0.6])
print("ground flicker mean %.3f max %.3f at %d (8-bit levels)" % (flick.mean(), flick.max(), ids[int(flick.argmax()) + 1]))
print("black frames", [i for i, m in zip(ids, means) if m < 1.0][:5], "mean brightness %.1f to %.1f" % (min(means), max(means)))
