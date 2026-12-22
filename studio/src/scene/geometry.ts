// Dimensions from show/geometry.py, in metres. The side wall is longer than the 0.1 guess: OpenStreetMap gives 29.7 m.
import type { Vec3, Wall } from "../shared/types";

export const PANEL = 2.4384;
export const PITCH = PANEL / 2;
export const PANELS = 12;
/** Length of each wall picture. Both walls use the same 3.5:1 strip. */
export const LENGTH = PANELS * PANEL;
export const EAST_LENGTH = 29.7;
export const WEST_LENGTH = 19.9;

export const BEAM_BOTTOM = 7.09;
export const SOFFIT = 7.6;
export const ROOF = 7.82;
export const CANOPY = 2.3;
export const STEM_DEPTH = 0.22;
export const STEM_FRONT = 0.075;
export const STEM_ROOT = 0.105;
export const GROUND = -0.14;

export const PICTURE_H = LENGTH / 3.5;
export const PICTURE_PX = { width: 3360, height: 960 } as const;

export interface Opening { left: number; right: number; bottom: number; top: number; kind: "window" | "door" }

export function stems(): number[] {
  return Array.from({ length: PANELS * 2 }, (_, i) => (i + 0.5) * PITCH);
}

/** Clear opening of a bay between stem roots. Bay 0 is the half bay at the left corner. */
export function bay(index: number): [left: number, right: number] {
  return [
    index === 0 ? 0 : (index - 0.5) * PITCH + STEM_ROOT,
    index === PANELS * 2 ? LENGTH : (index + 0.5) * PITCH - STEM_ROOT,
  ];
}

export function openings(wall: Wall): Opening[] {
  const make = (index: number, bottom: number, top: number, kind: Opening["kind"]): Opening => {
    const [left, right] = bay(index);
    return { left, right, bottom, top, kind };
  };
  if (wall === "east") return [2, 4].map((b) => make(b, 3.85, 6.46, "window"));
  return [
    ...[1, 9, 15, 19, 23].map((b) => make(b, 3.85, 6.46, "window")),
    ...[1, 4, 6, 8, 10, 15, 19, 23].map((b) => make(b, 0.43, 2.61, "window")),
    make(13, 0, 2.75, "door"),
  ];
}

/** World position of a point given along a wall (left to right as you face it), outward and up. */
export function onWall(wall: Wall, along: number, out: number, up: number): Vec3 {
  return wall === "east" ? [LENGTH + out, up, -along] : [along, up, out];
}

export function wallNormal(wall: Wall): Vec3 {
  return wall === "east" ? [1, 0, 0] : [0, 0, 1];
}

/** One lamp per panel, under the canopy. */
export function canopyLamps(): Vec3[] {
  return Array.from({ length: PANELS }, (_, k): Vec3 => [k * PANEL + PITCH, SOFFIT - 0.18, 0.96]);
}
