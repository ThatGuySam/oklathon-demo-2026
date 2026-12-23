import type { ProjectorSetup, ProjectorSpec, Wall } from "../shared/types";
import { defaultSite } from "./site";

export interface Projector {
  spec: ProjectorSpec;
  setup: ProjectorSetup;
}

/** Used only when the maker gives no contrast figure. An assumption, and it is reported as a problem. */
export const FALLBACK_CONTRAST = 1000;
/** Metres. Hides rounding, not real gaps. */
const TOLERANCE = 0.01;

/** Distance along the wall from its left end, height, and distance out from the wall, for a viewer facing it. */
function onWall([x, y, z]: readonly [number, number, number], wall: Wall) {
  return wall === "front"
    ? { along: x, up: y, out: z }
    : { along: -z, up: y, out: x - defaultSite.walls.front.width };
}

/** The part of the wall this projector must fill, in metres. The overlap is split evenly across each inner edge. */
function sliceSpan({ slice: [from, to], overlap, wall }: ProjectorSetup): { left: number; right: number } {
  const { width } = defaultSite.walls[wall];
  const half = Math.max(0, overlap) / 2;
  return {
    left: width * (from > 0 ? Math.max(0, from - half) : from),
    right: width * (to < 1 ? Math.min(1, to + half) : to),
  };
}

export function projectorLux(
  spec: ProjectorSpec,
  setup: ProjectorSetup,
): {
  white: number;
  black: number;
  imageWidth: number;
  imageHeight: number;
  pixelMm: number;
  distance: number;
  fits: boolean;
  problems: string[];
} {
  const problems: string[] = [];
  const wall = defaultSite.walls[setup.wall];
  const lens = onWall(setup.position, setup.wall);
  const aim = onWall(setup.target, setup.wall);
  // Lens shift keeps the picture square to the wall, so the throw is the straight distance to the wall plane.
  const distance = lens.out;
  if (!(distance > 0) || !(setup.throwRatio > 0) || !(spec.width > 0) || !(spec.height > 0)) {
    problems.push("The projector must be in front of the wall and have a throw ratio and pixel size above zero.");
    return { white: 0, black: 0, imageWidth: 0, imageHeight: 0, pixelMm: 0, distance, fits: false, problems };
  }

  const imageWidth = distance / setup.throwRatio;
  const imageHeight = (imageWidth * spec.height) / spec.width;
  let fits = true;

  if (setup.throwRatio < spec.throwMin - 1e-6 || setup.throwRatio > spec.throwMax + 1e-6) {
    fits = false;
    problems.push(`The lens cannot do a throw ratio of ${setup.throwRatio}. Its range is ${spec.throwMin} to ${spec.throwMax}.`);
  }
  const { left, right } = sliceSpan(setup);
  if (aim.along - imageWidth / 2 > left + TOLERANCE || aim.along + imageWidth / 2 < right - TOLERANCE) {
    fits = false;
    problems.push("The image does not reach both sides of its part of the wall.");
  }
  if (aim.up - imageHeight / 2 > TOLERANCE || aim.up + imageHeight / 2 < wall.pictureHeight - TOLERANCE) {
    fits = false;
    problems.push("The image does not reach the top and bottom of the wall picture.");
  }
  if (
    Math.abs(aim.up - lens.up) / imageHeight > spec.shiftV + 1e-3 ||
    Math.abs(aim.along - lens.along) / imageWidth > spec.shiftH + 1e-3
  ) {
    problems.push("Lens shift cannot reach this aim. The projector must be tilted or turned, which loses light and pixels.");
  }
  if (spec.contrast === null) {
    problems.push(`The maker gives no contrast figure. ${FALLBACK_CONTRAST}:1 was assumed.`);
  }

  // The rated light spreads over the whole image, so light that misses the wall is already lost here.
  const lumens = Math.max(0, spec.lumens) * Math.min(1, Math.max(0, setup.lightLoss));
  const white = lumens / (imageWidth * imageHeight);
  const black = white / Math.max(1, spec.contrast ?? FALLBACK_CONTRAST);
  return { white, black, imageWidth, imageHeight, pixelMm: (imageWidth / spec.width) * 1000, distance, fits, problems };
}

/** 0 to 1 across a soft edge centred on `edge`. Neighbours' ramps add up to 1. */
function ramp(u: number, edge: number, overlap: number): number {
  if (overlap <= 0) return u >= edge ? 1 : 0;
  return Math.min(1, Math.max(0, (u - edge) / overlap + 0.5));
}

const COLUMNS = 120;

/** Average light over the parts of the wall that have been given to a projector. No ambient light. */
export function pictureLight(wall: Wall, projectors: Projector[]): { white: number; black: number; fits: boolean } {
  const { width, pictureHeight } = defaultSite.walls[wall];
  const active = projectors
    .filter(({ setup }) => setup.enabled && setup.wall === wall)
    .map(({ spec, setup }) => ({ setup, light: projectorLux(spec, setup), aim: onWall(setup.target, wall) }));

  let white = 0;
  let black = 0;
  let used = 0;
  for (let i = 0; i < COLUMNS; i++) {
    const u = (i + 0.5) / COLUMNS;
    if (!active.some(({ setup }) => u >= setup.slice[0] && u <= setup.slice[1])) continue;
    used++;
    for (const { setup, light, aim } of active) {
      if (Math.abs(u * width - aim.along) > light.imageWidth / 2 + TOLERANCE) continue;
      const top = Math.min(pictureHeight, aim.up + light.imageHeight / 2);
      const bottom = Math.max(0, aim.up - light.imageHeight / 2);
      const covered = Math.max(0, top - bottom) / pictureHeight;
      const [from, to] = setup.slice;
      const rise = from > 0 ? ramp(u, from, setup.overlap) : 1;
      const fall = to < 1 ? 1 - ramp(u, to, setup.overlap) : 1;
      white += light.white * covered * rise * fall;
      // A projector leaks black light over its whole image, not just its slice.
      black += light.black * covered;
    }
  }
  if (used === 0) return { white: 0, black: 0, fits: false };
  return { white: white / used, black: black / used, fits: active.every(({ light }) => light.fits) };
}

const ROWS = 24;

export interface WallParts {
  /** Every small piece of wall that has a picture. `across` and `up` are 0 to 1 from the left and from the ground. */
  lit: { across: number; up: number; white: number; black: number }[];
  /** Plain sentences, one for each part of the wall with no picture. */
  dark: string[];
  fits: boolean;
}

/** Looks at the wall piece by piece, so one bright projector cannot hide a dark or faint part in an average. */
export function wallParts(wall: Wall, projectors: Projector[]): WallParts {
  const { width, pictureHeight } = defaultSite.walls[wall];
  const active = projectors
    .filter(({ setup }) => setup.enabled && setup.wall === wall)
    .map(({ spec, setup }) => ({ setup, light: projectorLux(spec, setup), aim: onWall(setup.target, wall) }))
    .filter(({ light }) => light.white > 0);

  // One row of cells for each height, from the ground up.
  const cells = Array.from({ length: ROWS }, (_, r) => Array.from({ length: COLUMNS }, (_, c) => {
    const across = (c + 0.5) / COLUMNS, up = (r + 0.5) / ROWS;
    let weight = 0, white = 0, black = 0;
    for (const { setup, light, aim } of active) {
      if (Math.abs(across * width - aim.along) > light.imageWidth / 2 + TOLERANCE) continue;
      if (Math.abs(up * pictureHeight - aim.up) > light.imageHeight / 2 + TOLERANCE) continue;
      const [from, to] = setup.slice;
      const share = (from > 0 ? ramp(across, from, setup.overlap) : 1) * (to < 1 ? 1 - ramp(across, to, setup.overlap) : 1);
      weight += share;
      white += light.white * share;
      black += light.black;
    }
    return { across, up, weight, white, black, dark: weight < 0.02 };
  }));
  for (const row of cells) {
    // A soft edge with no neighbour to meet it belongs to the dark part beside it. So the dark part grows while the picture
    // is still getting brighter. Left to right, then right to left.
    for (const line of [row, [...row].reverse()]) {
      for (let i = 1; i < line.length - 1; i++) {
        if (line[i - 1]!.dark && line[i]!.weight < line[i + 1]!.weight - 1e-6) line[i]!.dark = true;
      }
    }
  }

  const dark: string[] = [];
  const isDark = (column: number, row: number) => cells[row]![column]!.dark;
  const height = (column: number, fromTop: boolean) => {
    let n = 0;
    while (n < ROWS && isDark(column, fromTop ? ROWS - 1 - n : n)) n++;
    return n;
  };
  for (const [from, to] of runs(COLUMNS, (c) => height(c, true) === ROWS)) dark.push(noPicture(partName(wall, from, to)));
  for (const [fromTop, word] of [[true, "top"], [false, "bottom"]] as const) {
    const short = (c: number) => { const n = height(c, fromTop); return n > 0 && n < ROWS ? n : 0; };
    for (const [from, to] of runs(COLUMNS, (c) => short(c) > 0)) {
      const most = Math.max(...Array.from({ length: COLUMNS }, (_, c) => (c >= from * COLUMNS && c < to * COLUMNS ? short(c) : 0)));
      dark.push(noPicture(`the ${word} ${metres((most / ROWS) * pictureHeight)} of ${partName(wall, from, to)}`));
    }
  }
  return {
    lit: cells.flat().filter((cell) => !cell.dark).map(({ across, up, white, black }) => ({ across, up, white, black })),
    dark,
    fits: active.every(({ light }) => light.fits),
  };
}

/** Stretches of neighbouring steps that pass the test, as shares of the whole. */
export function runs(count: number, test: (index: number) => boolean): [from: number, to: number][] {
  const found: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= count; i++) {
    const on = i < count && test(i);
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      found.push([start / count, i / count]);
      start = -1;
    }
  }
  return found;
}

export const COLUMN_COUNT = COLUMNS;
const PARTS: [from: number, to: number, name: string][] = [
  [0, 1, "the wall"], [0, 1 / 2, "the left half of the wall"], [1 / 2, 1, "the right half of the wall"],
  [0, 1 / 3, "the left third of the wall"], [1 / 3, 2 / 3, "the middle third of the wall"], [2 / 3, 1, "the right third of the wall"],
  [0, 2 / 3, "the left two thirds of the wall"], [1 / 3, 1, "the right two thirds of the wall"],
];
/** Soft edges move a part's border by up to about half of their width. */
const CLOSE = 0.06;
const metres = (length: number): string => `${length < 10 ? Number(length.toFixed(1)) : Math.round(length)} m`;
const noPicture = (part: string): string => `${part[0]!.toUpperCase()}${part.slice(1)} ${part.startsWith("the left two") || part.startsWith("the right two") ? "have" : "has"} no picture.`;

/** Words for a stretch of wall, seen by someone facing it. */
export function partName(wall: Wall, from: number, to: number): string {
  const off = ([a, b]: [number, number, string]) => Math.max(Math.abs(a - from), Math.abs(b - to));
  const best = PARTS.reduce((a, b) => (off(b) < off(a) ? b : a));
  if (off(best) <= CLOSE && (best[1] - best[0] < 1 || off(best) < 0.01)) return best[2];
  const { width } = defaultSite.walls[wall];
  if (from < 0.01) return `the left ${metres(to * width)} of the wall`;
  if (to > 0.99) return `the right ${metres((1 - from) * width)} of the wall`;
  return `the strip of wall from ${metres(from * width)} to ${metres(to * width)} from the left end`;
}
