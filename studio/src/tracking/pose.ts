import type { Joint } from "../shared/types";
import { LOW_SCORE } from "./filter";
import { jointAt, type Point } from "./geometry";

export interface Limb { root: Point; middle: Point; end: Point }

/** A complete body in pixels. "Left" is the person's left, as the model names it. */
export interface Figure {
  head: Point;
  neck: Point;
  hips: Point;
  leftArm: Limb;
  rightArm: Limb;
  leftLeg: Limb;
  rightLeg: Limb;
}

/**
 * Turns 33 joints into a body that is always whole. `height` is the figure's standing height in pixels.
 * A missing joint is placed from its parent, and no bone may be longer than a real one, so a bad joint cannot
 * stretch across the wall. Null only when neither shoulders nor hips are known.
 */
export function buildFigure(joints: readonly Joint[], size: { width: number; height: number }, height: number): Figure | null {
  const point = (index: number): Point | null => {
    const joint = jointAt(joints, index);
    const usable = joint.score >= LOW_SCORE && Number.isFinite(joint.x) && Number.isFinite(joint.y);
    return usable ? { x: joint.x * size.width, y: joint.y * size.height } : null;
  };

  // Shoulders keep a minimum width, so the arms stay clear of the body when someone turns sideways.
  const side = sideOf(point(11), point(12)) || sideOf(point(23), point(24)) || sideOf(point(11), point(24)) || sideOf(point(23), point(12)) || 1;
  const shoulders = centre(point(11), point(12), side * 0.1 * height);
  const pelvis = centre(point(23), point(24), side * 0.06 * height);
  if (!shoulders && !pelvis) return null;
  const hips = pelvis ?? offset(shoulders, 0, 0.3 * height);
  const neck = limit(hips, shoulders ?? offset(hips, 0, -0.3 * height), 0.34 * height);

  const head = limit(neck, middle(point(7), point(8)) ?? point(0) ?? offset(neck, 0, -0.17 * height), 0.2 * height, 0.15 * height);

  // The cartoon's head is bigger than a real one, so raised arms would hide behind it. Move them out to its side.
  const clear = (joint: Point, sign: number): Point => {
    const reach = 0.24 * height, up = joint.y - head.y;
    if (Math.abs(up) >= reach) return joint;
    const across = Math.sqrt(reach * reach - up * up);
    return Math.hypot(joint.x - head.x, up) >= reach ? joint : { x: head.x + sign * across, y: joint.y };
  };
  const arm = (sign: number, [, elbow, wrist]: [number, number, number]): Limb => {
    const root = offset(neck, sign * 0.1 * height, 0.02 * height);
    const joint = clear(limit(root, point(elbow) ?? offset(root, sign * 0.1 * height, 0.12 * height), 0.19 * height), sign);
    return { root, middle: joint, end: clear(limit(joint, point(wrist) ?? offset(joint, sign * 0.05 * height, 0.15 * height), 0.19 * height), sign) };
  };
  const leg = (sign: number, [, knee, ankle]: [number, number, number]): Limb => {
    const root = offset(hips, sign * 0.065 * height, 0);
    const joint = limit(root, point(knee) ?? offset(root, sign * 0.03 * height, 0.24 * height), 0.28 * height);
    return { root, middle: joint, end: limit(joint, point(ankle) ?? offset(joint, sign * 0.01 * height, 0.24 * height), 0.28 * height) };
  };
  return {
    head, neck, hips,
    leftArm: arm(side, [11, 13, 15]), rightArm: arm(-side, [12, 14, 16]),
    leftLeg: leg(side, [23, 25, 27]), rightLeg: leg(-side, [24, 26, 28]),
  };
}

/** Centre of a left and right pair. When one is missing, half a body width is added so the body does not lean. */
function centre(left: Point | null, right: Point | null, half: number): Point | null {
  if (left && right) return middle(left, right);
  return left ? offset(left, -half, 0) : right ? offset(right, half, 0) : null;
}

function middle(a: Point | null, b: Point | null): Point | null {
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a ?? b;
}

/** 1 when the person's left is on the right of the picture, -1 when it is on the left, 0 when unknown. */
function sideOf(left: Point | null, right: Point | null): number {
  return left && right ? Math.sign(left.x - right.x) : 0;
}

function offset(from: Point | null, x: number, y: number): Point {
  return { x: (from?.x ?? 0) + x, y: (from?.y ?? 0) + y };
}

/** Keeps `to` within a distance range of `from`, along the same direction. Straight up when they coincide. */
function limit(from: Point, to: Point, longest: number, shortest = 0): Point {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
  if (length < 1e-6) return { x: from.x, y: from.y - shortest };
  const scale = Math.min(longest, Math.max(shortest, length)) / length;
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}
