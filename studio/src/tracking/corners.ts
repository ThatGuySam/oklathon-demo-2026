import type { Corners } from "../shared/types";
import { isConvex, type Point } from "./geometry";

export interface Picture { data: ArrayLike<number>; width: number; height: number }

/** Smallest useful difference between lit and unlit areas, out of 255. */
const MIN_CONTRAST = 14;

/**
 * Finds the wall picture from one camera frame with the picture black and one with it white.
 * Keep the camera still and its exposure locked between the two. Returns null when unsure.
 */
export function autoWallCorners(imageBefore: Picture, imageAfter: Picture): Corners | null {
  if (imageBefore.width !== imageAfter.width || imageBefore.height !== imageAfter.height) return null;
  const { diff, width, height } = difference(imageBefore, imageAfter);
  const threshold = otsu(diff);
  if (threshold === null) return null;
  const lit = largestPatch(diff, width, height, threshold);
  if (lit.count < 0.02 * width * height) return null;

  const top: Point[] = [], bottom: Point[] = [], left: Point[] = [], right: Point[] = [];
  for (let x = 0; x < width; x++) {
    let first = -1, last = -1;
    for (let y = 0; y < height; y++) if (lit.mask[y * width + x]) { if (first < 0) first = y; last = y; }
    if (first >= 0) { top.push({ x, y: first }); bottom.push({ x, y: last + 1 }); }
  }
  for (let y = 0; y < height; y++) {
    let first = -1, last = -1;
    for (let x = 0; x < width; x++) if (lit.mask[y * width + x]) { if (first < 0) first = x; last = x; }
    if (first >= 0) { left.push({ x: first, y }); right.push({ x: last + 1, y }); }
  }
  // Top and bottom are y = m x + c. Left and right are x = m y + c, so swap their axes for the fit.
  const swap = (points: Point[]) => points.map(({ x, y }) => ({ x: y, y: x }));
  const t = fitLine(top), b = fitLine(bottom), l = fitLine(swap(left)), r = fitLine(swap(right));
  if (!t || !b || !l || !r) return null;

  const pixels = [cross(t, l), cross(t, r), cross(b, r), cross(b, l)] as const;
  // A corner outside the frame means the camera does not see the whole picture.
  if (pixels.some(({ x, y }) => x < 1 || y < 1 || x > width - 1 || y > height - 1)) return null;
  const unit = ({ x, y }: Point): [number, number] => [x / width, y / height];
  const corners: Corners = [unit(pixels[0]), unit(pixels[1]), unit(pixels[2]), unit(pixels[3])];
  return isConvex(corners) && agrees(lit.mask, lit.count, width, height, pixels) ? corners : null;
}

/** Brightness gained, averaged into blocks so the result is at most about 320 wide and less noisy. */
function difference(before: Picture, after: Picture): { diff: Float32Array; width: number; height: number } {
  const step = Math.max(1, Math.ceil(before.width / 320));
  const width = Math.floor(before.width / step), height = Math.floor(before.height / step);
  const diff = new Float32Array(width * height);
  const light = (image: Picture, i: number) =>
    0.2126 * (image.data[i] ?? 0) + 0.7152 * (image.data[i + 1] ?? 0) + 0.0722 * (image.data[i + 2] ?? 0);
  for (let y = 0; y < height * step; y++) {
    for (let x = 0; x < width * step; x++) {
      const i = (y * before.width + x) * 4;
      const cell = Math.floor(y / step) * width + Math.floor(x / step);
      diff[cell] = (diff[cell] ?? 0) + (light(after, i) - light(before, i)) / (step * step);
    }
  }
  return { diff, width, height };
}

/** Otsu's method: the threshold that best separates two groups. Null when they are too alike. */
function otsu(values: Float32Array): number | null {
  const bins = new Array<number>(256).fill(0);
  let sum = 0;
  for (const value of values) {
    const bin = Math.min(255, Math.max(0, Math.round(value)));
    bins[bin] = (bins[bin] ?? 0) + 1;
    sum += bin;
  }
  let below = 0, belowSum = 0, best = 0, threshold: number | null = null;
  bins.forEach((count, bin) => {
    below += count;
    belowSum += count * bin;
    const above = values.length - below;
    if (below === 0 || above === 0) return;
    const gap = (sum - belowSum) / above - belowSum / below;
    const spread = below * above * gap * gap;
    if (spread > best) {
      best = spread;
      threshold = gap >= MIN_CONTRAST ? bin + 0.5 : null;
    }
  });
  return threshold;
}

function largestPatch(diff: Float32Array, width: number, height: number, threshold: number): { mask: Uint8Array; count: number } {
  const label = new Int32Array(diff.length);
  let best = 0, bestCount = 0, next = 0;
  for (let start = 0; start < diff.length; start++) {
    if (label[start] || (diff[start] ?? 0) <= threshold) continue;
    label[start] = ++next;
    const stack = [start];
    let count = 0;
    for (let cell = stack.pop(); cell !== undefined; cell = stack.pop()) {
      count++;
      const x = cell % width;
      const near = [x > 0 ? cell - 1 : -1, x < width - 1 ? cell + 1 : -1, cell - width, cell + width];
      for (const n of near) {
        if (n < 0 || n >= diff.length || label[n] || (diff[n] ?? 0) <= threshold) continue;
        label[n] = next;
        stack.push(n);
      }
    }
    if (count > bestCount) { best = next; bestCount = count; }
  }
  return { mask: Uint8Array.from(label, (value) => (best > 0 && value === best ? 1 : 0)), count: bestCount };
}

interface Line { slope: number; offset: number }

/** Tries many point pairs and keeps the line most points agree with, so windows and a dark door do not bend it. */
function fitLine(points: Point[]): Line | null {
  // The ends belong to the neighbouring edges when the wall is tilted.
  const cut = Math.floor(points.length * 0.06);
  const used = points.slice(cut, points.length - cut);
  if (used.length < 12) return null;
  const stride = Math.max(1, Math.floor(used.length / 40));
  let best: Point[] = [];
  for (let i = 0; i < used.length; i += stride) {
    for (let j = i + Math.floor(used.length / 4); j < used.length; j += stride) {
      const a = used[i], b = used[j];
      if (!a || !b) continue;
      const slope = (b.y - a.y) / (b.x - a.x);
      const near = used.filter((p) => Math.abs(p.y - a.y - slope * (p.x - a.x)) <= 1.5);
      if (near.length > best.length) best = near;
    }
  }
  if (best.length < used.length * 0.45) return null;
  const mx = best.reduce((total, p) => total + p.x, 0) / best.length;
  const my = best.reduce((total, p) => total + p.y, 0) / best.length;
  let xy = 0, xx = 0;
  for (const p of best) { xy += (p.x - mx) * (p.y - my); xx += (p.x - mx) ** 2; }
  const slope = xx > 0 ? xy / xx : 0;
  return { slope, offset: my - slope * mx };
}

/** Meets y = m x + c with x = n y + d. */
function cross(flat: Line, steep: Line): Point {
  const y = (flat.slope * steep.offset + flat.offset) / (1 - flat.slope * steep.slope);
  return { x: steep.slope * y + steep.offset, y };
}

/** The shape must be mostly lit, and nearly all lit pixels must be inside it. Windows stay dark, so 60 percent is enough. */
function agrees(mask: Uint8Array, count: number, width: number, height: number, quad: readonly Point[]): boolean {
  let area = 0, litInside = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = quad.every((p, i) => {
        const q = quad[(i + 1) % quad.length] ?? p;
        return (q.x - p.x) * (y + 0.5 - p.y) - (q.y - p.y) * (x + 0.5 - p.x) >= 0;
      });
      if (!inside) continue;
      area++;
      litInside += mask[y * width + x] ?? 0;
    }
  }
  return area > 0 && litInside / area > 0.6 && litInside / count > 0.9;
}
