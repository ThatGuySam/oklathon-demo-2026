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
