// Projector and lamp maths with no DOM or WebGL. shaders.ts repeats the same formulas on the GPU.
import type { Corners, ProjectorSetup, ProjectorSpec, Vec3, Wall } from "../shared/types";
import { BEAM_BOTTOM, CANOPY, LENGTH, PICTURE_H, PITCH, STEM_DEPTH, canopyLamps, onWall, wallNormal } from "./geometry";

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
export function unit(a: Vec3): Vec3 {
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
}
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

export interface Beam {
  position: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  /** Multiplies the slope away from the axis. Subtracting `shift` then gives -1 to 1 across the image. */
  scale: [x: number, y: number];
  shift: [x: number, y: number];
  /** Lux at 1 m on a surface square to the axis. */
  luxAt1m: number;
}

/**
 * The image is square to the wall and lens shift moves it to the aim point, the same model as src/light/projector.ts.
 * So the preview and the numbers in the panel agree.
 */
export function beam(spec: ProjectorSpec, setup: ProjectorSetup): Beam {
  const [nx, ny, nz] = wallNormal(setup.wall);
  const forward: Vec3 = [-nx, -ny, -nz];
  const right = cross(forward, [0, 1, 0]);
  const up: Vec3 = [0, 1, 0];
  const aspect = spec.width / spec.height;
  const t = setup.throwRatio;
  const scale: [number, number] = [2 * t, 2 * t * aspect];
  const aim = sub(setup.target, setup.position);
  const depth = Math.max(0.01, dot(aim, forward));
  return {
    position: setup.position,
    forward,
    right,
    up,
    scale,
    shift: [(dot(aim, right) / depth) * scale[0], (dot(aim, up) / depth) * scale[1]],
    // The image at 1 m is 1/t wide and 1/(t * aspect) high, and the light is spread evenly over it.
    luxAt1m: spec.lumens * setup.lightLoss * t * t * aspect,
  };
}

/** Where a world point falls in the projector image: -1 to 1, y up. Null when it is behind the lens. */
export function toRaster(b: Beam, point: Vec3): [number, number] | null {
  const d = sub(point, b.position);
  const depth = dot(d, b.forward);
  if (depth <= 0.01) return null;
  return [(dot(d, b.right) / depth) * b.scale[0] - b.shift[0], (dot(d, b.up) / depth) * b.scale[1] - b.shift[1]];
}

/** Full-white lux on a surface, before soft edges and shadows. */
export function whiteLux(b: Beam, point: Vec3, normal: Vec3): number {
  const at = toRaster(b, point);
  if (!at || Math.abs(at[0]) > 1 || Math.abs(at[1]) > 1) return 0;
  const d = sub(point, b.position);
  const depth = dot(d, b.forward);
  // Lux square to the ray is (luxAt1m / depth²) / cos(axis angle). Incidence then scales it by cos(surface angle).
  return Math.max(0, ((b.luxAt1m / depth ** 2) * -dot(d, normal)) / depth);
}

/** The slice with half of the overlap added on each inner side. */
export function paddedSlice(setup: Pick<ProjectorSetup, "slice" | "overlap">): [from: number, to: number] {
  const [from, to] = setup.slice;
  const half = setup.overlap / 2;
  return [from > 0 ? from - half : 0, to < 1 ? to + half : 1];
}

const ramp = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** Share of light this projector gives at u, 0 to 1 across the wall. Neighbours with the same overlap add up to 1. */
export function blendWeight(setup: Pick<ProjectorSetup, "slice" | "overlap">, u: number): number {
  const [from, to] = paddedSlice(setup);
  if (u < from || u > to) return 0;
  if (setup.overlap <= 0) return 1;
  const left = setup.slice[0] > 0 ? ramp((u - from) / setup.overlap) : 1;
  const right = setup.slice[1] < 1 ? ramp((to - u) / setup.overlap) : 1;
  return left * right;
}

/** Output corners that put the slice square on the wall, worked out from the projector's position and aim. */
export function cornersFromPosition(spec: ProjectorSpec, setup: ProjectorSetup): Corners | null {
  const b = beam(spec, setup);
  const [from, to] = paddedSlice(setup);
  const found = ([[from, 1], [to, 1], [to, 0], [from, 0]] as const).map(([u, v]) => {
    const at = toRaster(b, onWall(setup.wall, u * LENGTH, STEM_DEPTH, v * PICTURE_H));
    return at ? ([(at[0] + 1) / 2, (1 - at[1]) / 2] as [number, number]) : null;
  });
  const [a, c, d, e] = found;
  return a && c && d && e ? [a, c, d, e] : null;
}

/** Row-major 3x3. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Maps the unit square (0,0 top left) onto four corners. Null when the corners do not make a usable shape. */
export function squareToQuad(corners: Corners): Mat3 | null {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(den) < 1e-9) return null;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

export function invert(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const s = 1 / det;
  return [A * s, (c * h - b * i) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, (c * d - a * f) * s, C * s, (b * g - a * h) * s, (a * e - b * d) * s];
}

export function apply(m: Mat3, x: number, y: number): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/** True when the corners go clockwise around a shape with no dents or crossings. */
export function usableCorners(c: Corners): boolean {
  return c.every((p, i) => {
    const q = c[(i + 1) % 4]!, r = c[(i + 2) % 4]!;
    return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) > 1e-5;
  });
}

/** Lux from one 1 candela canopy lamp. Beams and stems beside the lamp block it. */
export function lampLux(lamp: Vec3, point: Vec3, normal: Vec3): number {
  const d = sub(lamp, point);
  const r2 = dot(d, d);
  const facing = dot(d, normal);
  if (facing <= 0) return 0;
  const across = point[0] - lamp[0];
  const stem = PITCH / 2;
  if (Math.abs(across) > stem) {
    const s = stem / Math.abs(across);
    const y = lamp[1] + (point[1] - lamp[1]) * s;
    const z = lamp[2] + (point[2] - lamp[2]) * s;
    if ((y > BEAM_BOTTOM && z < CANOPY) || z < STEM_DEPTH) return 0;
  }
  return facing / (r2 * Math.sqrt(r2));
}

function wallMean(wall: Wall, value: (point: Vec3) => number): number {
  // Each stem throws an 18 cm lamp shadow beside it. Steps of 8 cm see it. Wider ones miss it or count it twice.
  const nx = 384, ny = 48;
  let sum = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) sum += value(onWall(wall, ((i + 0.5) / nx) * LENGTH, 0, ((j + 0.5) / ny) * BEAM_BOTTOM));
  }
  return sum / (nx * ny);
}

let luxPerCandela = 0;

/** Candela for each canopy lamp so that the front wall averages this many lux. */
export function lampCandela(averageLux: number): number {
  if (!luxPerCandela) {
    const lamps = canopyLamps(), normal = wallNormal("front");
    luxPerCandela = wallMean("front", (p) => lamps.reduce((sum, lamp) => sum + lampLux(lamp, p, normal), 0));
  }
  return averageLux / luxPerCandela;
}

/** Share of an even sky's light on the front wall that gets in under the canopy. */
export function canopyOpenSky(height: number): number {
  const rise = Math.max(0, BEAM_BOTTOM - height);
  return rise / Math.hypot(rise, CANOPY);
}

export function meanCanopyOpenSky(): number {
  return wallMean("front", (p) => canopyOpenSky(p[1]));
}

/**
 * Exposure in 1 / (cd/m²). "eye" follows the scene with the key-value curve of Krawczyk and others (2005), so night
 * still looks like night. It also holds back for sunlit concrete, so that keeps its texture. "camera" stays at f/2.8,
 * 1/15 s, ISO 1600.
 */
export function exposureFor(mode: "eye" | "camera", averageLuminance: number, sunlitLuminance = 0): number {
  if (mode === "camera") {
    const ev100 = Math.log2((2.8 * 2.8) / (1 / 15)) - Math.log2(1600 / 100);
    return 1 / (1.2 * 2 ** ev100);
  }
  const l = Math.max(averageLuminance, 1e-3);
  return Math.min((1.03 - 2 / (2 + Math.log10(l + 1))) / l, sunlitLuminance > 0 ? 0.55 / sunlitLuminance : Infinity);
}
