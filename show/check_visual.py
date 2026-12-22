"""Look for jumps, dead frames and an imperfect loop in the wall visual."""
import os
import sys

import cv2
import numpy as np

root = sys.argv[1]
for name in ("front", "side"):
    files = sorted(os.listdir(os.path.join(root, name)))
    small = [cv2.imread(os.path.join(root, name, f), cv2.IMREAD_REDUCED_COLOR_8).astype(np.float32) for f in files]
    step = np.array([np.abs(b - a).mean() for a, b in zip(small, small[1:])])
    near = np.array([np.median(step[max(0, i - 5):i + 6]) for i in range(len(step))])
    jumps = [(i + 1, round(float(step[i]), 2), round(float(near[i]), 2)) for i in range(len(step)) if step[i] > 2.5 * near[i] + 0.6]
    mean = np.array([s.mean() for s in small])
    dark = [i for i in range(60, 900) if mean[i] < 4]
    frozen = [i + 1 for i in range(60, 900) if step[i] < 0.02]
    print(name, "frames", len(files), "jumps", jumps, "dark", dark[:5], "frozen", frozen[:5],
          "first/last mean", round(float(mean[0]), 2), round(float(mean[-1]), 2), "peak mean", round(float(mean.max()), 1), "at", int(mean.argmax()))
