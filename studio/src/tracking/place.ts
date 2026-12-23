import type { Joint, TrackingSetup } from "../shared/types";
import { LOW_SCORE } from "./filter";
import { bottomEdgeY, wallImageHeight, wallMapping, type Point } from "./geometry";

/** Width divided by height of the front wall picture, 3360 by 960. */
export const WALL_ASPECT = 3.5;
/** The cartoon's feet stay above the picture's bottom edge. The ground guard relies on this gap. */
const FLOOR = 0.93;
const EDGE = 0.01;

/** Cartoon height as a fraction of the wall picture. The cap leaves room for raised arms. */
export function figureHeight(setup: TrackingSetup): number {
  return Math.min(0.7, Math.max(0.1, 0.42 * setup.characterScale));
}

/**
 * Puts a person on the wall picture.
 * Wall mode: people stand in front of the wall, so sending their joints straight through the homography would
 * put near people below the picture and make them huge. Instead the hips choose a column in the camera image.
 * We follow it to the wall's bottom edge and read the position there, so the cartoon appears right behind them.
 * Hips are steadier than feet, which swing. Feet still set the floor, so jumps and crouches show.
 * Elsewhere mode: the middle 80 percent of the camera view spans the wall.
 */
export function placeOnWall(
  person: { joints: Joint[]; hip: Point; height: number; floor: number },
  setup: TrackingSetup,
  aspect: number,
): Joint[] {
  const flip = setup.mode === "elsewhere" && setup.mirror ? -1 : 1;
  const figure = figureHeight(setup);
  const scale = figure / person.height;
  const centre = wallColumn(person.hip.x, setup, flip);
  const placed = person.joints.map((joint) => ({
    x: centre + (flip * (joint.x - person.hip.x) * aspect * scale) / WALL_ASPECT,
    y: FLOOR - (person.floor - joint.y) * scale,
    z: joint.z * scale,
    score: joint.score,
  }));

  const xs = placed.filter((joint) => joint.score >= LOW_SCORE).map((joint) => joint.x);
  const left = Math.min(centre, ...xs), right = Math.max(centre, ...xs);
  const shift = Math.max(0, EDGE - left) - Math.max(0, right - (1 - EDGE));
  // When the feet are hidden the floor is a guess. A deep crouch is the lowest the cartoon may go.
  const hips = FLOOR - (person.floor - person.hip.y) * scale;
  const lift = Math.max(0, hips - (FLOOR - 0.22 * figure));
  return placed.map((joint) => ({ ...joint, x: inside(joint.x + shift), y: inside(joint.y - lift) }));
}

function wallColumn(x: number, setup: TrackingSetup, flip: 1 | -1): number {
  if (setup.mode === "elsewhere") return clamp01(((flip < 0 ? 1 - x : x) - 0.1) / 0.8);
  const mapping = wallMapping(setup.wallCorners);
  return clamp01(mapping ? mapping.toWall({ x, y: bottomEdgeY(setup.wallCorners, x) }).x : x);
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const inside = (value: number) => Math.min(1 - EDGE, Math.max(EDGE, value));

export interface Region { x: number; y: number; width: number; height: number }
export const WHOLE: Region = { x: 0, y: 0, width: 1, height: 1 };

/**
 * The part of the camera image to examine next, as fractions.
 * The model shrinks its input a lot, and a child in front of a 29 m wall is a small part of the frame.
 * So wall mode looks at square crops: around people already found, and in turn along the foot of the wall.
 */
export function nextRegion(
  turn: number,
  followed: { hip: Point; height: number }[],
  setup: TrackingSetup,
  aspect: number,
): Region {
  if (setup.mode === "elsewhere") return WHOLE;
  const full = followed.length >= setup.maxPeople;
  if (followed.length > 0 && (full || turn % 2 === 0)) {
    const target = followed[Math.floor(full ? turn : turn / 2) % Math.min(followed.length, Math.max(1, setup.maxPeople))];
    if (target) return square(target.hip.x, target.hip.y, target.height * 2.6, aspect);
  }
  const tiles = searchRegions(setup, aspect);
  return tiles[Math.floor(followed.length > 0 ? turn / 2 : turn) % tiles.length] ?? WHOLE;
}

export function searchRegions(setup: TrackingSetup, aspect: number): Region[] {
  const corners = setup.wallCorners;
  const wall = wallImageHeight(corners);
  if (!wallMapping(corners) || wall < 0.05) return [WHOLE];
  const side = Math.max(0.3, wall * 0.8);
  const from = Math.max(0, corners[3][0]), to = Math.min(1, corners[2][0]);
  const count = Math.max(1, Math.ceil(((to - from) * aspect) / (side * 0.7)));
  const tiles = Array.from({ length: count }, (_, i) => {
    const x = from + ((i + 0.5) / count) * (to - from);
    return square(x, bottomEdgeY(corners, x) - side * 0.1, side, aspect);
  });
  return [...tiles, WHOLE];
}

/** A square in pixels, moved to fit inside the image. */
function square(cx: number, cy: number, side: number, aspect: number): Region {
  const height = Math.min(1, side), width = Math.min(1, height / aspect);
  return {
    x: Math.min(1 - width, Math.max(0, cx - width / 2)),
    y: Math.min(1 - height, Math.max(0, cy - height / 2)),
    width, height,
  };
}
