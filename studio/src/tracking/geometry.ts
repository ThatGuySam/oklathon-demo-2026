import type { Corners, Joint } from "../shared/types";

export interface Point { x: number; y: number }

export interface WallMapping {
  /** Camera image point to wall picture point, both 0 to 1. */
  toWall(point: Point): Point;
  toImage(point: Point): Point;
}

type Matrix = [number, number, number, number, number, number, number, number, number];

function apply(m: Matrix, { x, y }: Point): Point {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

/** Four-point homography between the camera image and the wall picture. Null when the corners do not make a convex shape. */
export function wallMapping(corners: Corners): WallMapping | null {
  if (!isConvex(corners)) return null;
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners;
  const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;
  const forward: Matrix = [a, b, c, d, e, f, g, h, 1];
  // The adjugate is enough: a homography does not change when scaled.
  const inverse: Matrix = [
    e - f * h, c * h - b, b * f - c * e,
    f * g - d, a - c * g, c * d - a * f,
    d * h - e * g, b * g - a * h, a * e - b * d,
  ];
  return { toWall: (p) => apply(inverse, p), toImage: (p) => apply(forward, p) };
}

/** True for corners listed clockwise on screen, starting top left, with a real area. */
export function isConvex(corners: Corners): boolean {
  const [a, b, c, d] = corners;
  const turns = [[a, b, c], [b, c, d], [c, d, a], [d, a, b]] as const;
  return turns.every(([p, q, r]) => (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) > 1e-5);
}

/** Image y of the wall's bottom edge under image column x. The line continues past both ends. */
export function bottomEdgeY(corners: Corners, x: number): number {
  const [, , right, left] = corners;
  const t = (x - left[0]) / (right[0] - left[0] || 1e-6);
  return left[1] + t * (right[1] - left[1]);
}

/** Mean height of the wall picture in the camera image. */
export function wallImageHeight(corners: Corners): number {
  const [tl, tr, br, bl] = corners;
  return (bl[1] - tl[1] + br[1] - tr[1]) / 2;
}

export const NOSE = 0, L_SHOULDER = 11, R_SHOULDER = 12, L_HIP = 23, R_HIP = 24;
const FEET = [27, 28, 29, 30, 31, 32];
const SEEN = 0.5;
const NO_JOINT: Joint = { x: 0, y: 0, z: 0, score: 0 };

export function jointAt(joints: readonly Joint[], index: number): Joint {
  return joints[index] ?? NO_JOINT;
}

/** Average of two joints by score, so a hidden side does not pull the middle away. */
export function between(a: Joint, b: Joint): Joint {
  const total = a.score + b.score;
  const t = total > 0 ? b.score / total : 0.5;
  return {
    x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
    score: Math.max(a.score, b.score),
  };
}

export interface Body {
  joints: Joint[];
  /** Middle of the hips in the image, 0 to 1. */
  hip: Point;
  /** Lowest clearly seen foot, or null. */
  foot: Point | null;
  /** Standing height as a fraction of the image height, estimated from the torso or the whole body. */
  height: number;
}

/** Null when the torso is not clearly visible or the body is too small to trust. */
export function measureBody(joints: Joint[], aspect: number): Body | null {
  const shoulder = between(jointAt(joints, L_SHOULDER), jointAt(joints, R_SHOULDER));
  const hip = between(jointAt(joints, L_HIP), jointAt(joints, R_HIP));
  if (shoulder.score < SEEN || hip.score < SEEN) return null;
  let foot: Point | null = null;
  for (const index of FEET) {
    const joint = jointAt(joints, index);
    if (joint.score >= SEEN && (!foot || joint.y > foot.y)) foot = { x: joint.x, y: joint.y };
  }
  // Typical proportions: the torso is about 0.31 of standing height, nose to floor about 0.9.
  let height = Math.hypot((shoulder.x - hip.x) * aspect, shoulder.y - hip.y) / 0.31;
  const nose = jointAt(joints, NOSE);
  if (foot && nose.score >= SEEN) height = Math.max(height, (foot.y - nose.y) / 0.9);
  return height >= 0.04 && Number.isFinite(height) ? { joints, hip: { x: hip.x, y: hip.y }, foot, height } : null;
}

/** How far below the wall's bottom edge feet must be, as a fraction of the wall's height in the image. */
export const GROUND_MARGIN = 0.02;

/** The wall is about 8.4 m high. A person is rarely over 2.1 m, so this is the tallest anyone looks when they stand at the wall. */
const PERSON_TO_WALL = 2.1 / 8.36;
/** Someone who looks taller than that is nearer, so their feet must also be lower. This allows a camera only 85 cm above the ground. */
const NEARER_IS_LOWER = 0.4;

/**
 * Guard against the picture itself. A projected whale or cartoon lies wholly inside the wall picture.
 * A real person stands on the ground nearer the camera, so the camera sees their feet below the wall's bottom edge.
 * Someone close to the camera may have their feet cut off. Then their hips must already be below the edge.
 * A tall body whose feet are only just below the edge is a cartoon or its reflection on wet ground.
 */
export function standsOnGround(body: Body, corners: Corners): boolean {
  const lowest = body.foot ?? body.hip;
  const wall = wallImageHeight(corners);
  const floor = body.foot?.y ?? body.hip.y + 0.52 * body.height;
  const needed = NEARER_IS_LOWER * (body.height - PERSON_TO_WALL * wall);
  const upright = jointAt(body.joints, NOSE).y < lowest.y;
  return upright && lowest.y >= bottomEdgeY(corners, lowest.x) + GROUND_MARGIN * wall
    && floor >= bottomEdgeY(corners, lowest.x) + needed;
}
