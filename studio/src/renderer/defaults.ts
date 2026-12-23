import { usualShare } from "../light";
import { siteDefaults } from "../light/site";
import { customProjector, findProjector, projectors, resolveSpec } from "../projectors";
import { LENGTH, PICTURE_H, onWall } from "../scene/geometry";
import { cornersFromPosition } from "../scene/optics";
import type { Corners, ProjectorSetup, ProjectorSpec, Settings, Wall } from "../shared/types";

/** Two of these light the front wall well after dark. One rates poor. */
const DEFAULT_MODEL = "panasonic-pt-rz21k";

/** Nobody has confirmed an event date. The panel says so while this date is set. */
export const ASSUMED_DATE = "2027-04-17";
export const FULL_FRAME: Corners = [[0, 0], [1, 0], [1, 1], [0, 1]];

const round = (n: number): number => Math.round(n * 100) / 100;

/** Moves a projector straight back from its slice until the image just covers it, and aims at the middle. */
export function placeForSlice(setup: ProjectorSetup): ProjectorSetup {
  const spec = resolveSpec(setup);
  const [from, to] = setup.slice;
  const share = Math.min(1, to + (to < 1 ? setup.overlap / 2 : 0)) - Math.max(0, from - (from > 0 ? setup.overlap / 2 : 0));
  const middle = (Math.min(1, to + (to < 1 ? setup.overlap / 2 : 0)) + Math.max(0, from - (from > 0 ? setup.overlap / 2 : 0))) / 2;
  // The picture must cover the slice's width and the whole height of the wall.
  const width = Math.max(share * LENGTH, PICTURE_H * (spec.width / spec.height)) * 1.02;
  const throwRatio = Math.min(spec.throwMax, Math.max(spec.throwMin, setup.throwRatio));
  const placed: ProjectorSetup = {
    ...setup,
    throwRatio,
    position: onWall(setup.wall, round(middle * LENGTH), round(width * throwRatio), 2).map(round) as ProjectorSetup["position"],
    target: onWall(setup.wall, round(middle * LENGTH), 0, round(PICTURE_H / 2)).map(round) as ProjectorSetup["target"],
  };
  return { ...placed, corners: calculatedCorners(placed) ?? FULL_FRAME };
}

/** Output corners worked out from the projector's position, zoom and part of the wall. Null when it points away from the wall. */
export function calculatedCorners(setup: ProjectorSetup): Corners | null {
  let spec: ProjectorSpec;
  try {
    spec = resolveSpec(setup);
  } catch {
    // Only the shape of the picture matters here, so half-typed lumens or zoom must not make the corners look moved.
    spec = { ...(findProjector(setup.spec) ?? customProjector()), ...setup.custom };
  }
  const corners = cornersFromPosition(spec, setup);
  return corners && corners.flat().every(Number.isFinite) ? roundCorners(corners) : null;
}

/** True when the corners are not the calculated ones, so somebody moved them to fit the real wall. */
export function cornersMovedByHand(setup: ProjectorSetup): boolean {
  const from = calculatedCorners(setup) ?? FULL_FRAME;
  return setup.corners.some((corner, i) => corner.some((value, k) => Math.abs(value - from[i]![k]!) > 2e-4));
}

/** Corners moved by hand stay through any other edit. Calculated ones follow it. */
export function keepHandCorners(before: ProjectorSetup, after: ProjectorSetup): ProjectorSetup {
  return { ...after, corners: cornersMovedByHand(before) ? before.corners : (calculatedCorners(after) ?? after.corners) };
}

export function roundCorners(c: Corners): Corners {
  const at = (p: [number, number]): [number, number] => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
  return [at(c[0]), at(c[1]), at(c[2]), at(c[3])];
}

function newProjector(id: string, wall: Wall, slice: [number, number], like?: ProjectorSetup): ProjectorSetup {
  // The list may be empty. "custom" starts from example values that are labelled as such.
  const listed = findProjector(DEFAULT_MODEL) ?? projectors[0];
  const base: ProjectorSetup = {
    id, spec: listed?.id ?? "custom", enabled: true, wall, position: [0, 2, 30], target: [0, 4, 0],
    throwRatio: listed?.throwMin ?? 1, lightLoss: usualShare(listed ?? { light: "unknown" }), slice, overlap: 0.1, displayId: null, displayLabel: "", corners: FULL_FRAME,
    ...(listed ? {} : { custom: {} }),
  };
  if (!like) return placeForSlice(base);
  const model = { spec: like.spec, throwRatio: like.throwRatio, lightLoss: like.lightLoss, ...(like.custom ? { custom: { ...like.custom } } : {}) };
  try {
    return placeForSlice({ ...base, ...model });
  } catch {
    // The copied numbers cannot be used yet. The panel says why, and this keeps them there to be mended.
    return { ...placeForSlice(base), ...model };
  }
}

/** Where three projectors go. Three side by side are the brightest choice for the front wall. */
export type Layout = "front" | "side";

export const layoutOf = (list: ProjectorSetup[]): Layout => (list.length === 3 && list.some((p) => p.wall === "east") ? "side" : "front");

/** One covers the front. Two share it. Three share it too, or the third takes the side wall. Models, screens and corners moved by hand are kept. */
export function withCount(current: ProjectorSetup[], count: 1 | 2 | 3, layout: Layout = "front"): ProjectorSetup[] {
  const side = count === 3 && layout === "side", across = side ? 2 : count;
  const ids = current.map((p) => p.id);
  return Array.from({ length: count }, (_, i) => {
    const east = side && i === 2;
    const old = current[i];
    if (!old) ids.push(unusedId(ids, i));
    const made = newProjector(ids[i]!, east ? "east" : "front", east ? [0, 1] : [i / across, (i + 1) / across], old ?? current[0]);
    return old ? { ...keepHandCorners(old, made), displayId: old.displayId, displayLabel: old.displayLabel } : made;
  });
}

function unusedId(ids: string[], index: number): string {
  let n = index + 1;
  while (ids.includes(`projector-${n}`)) n++;
  return `projector-${n}`;
}

export function defaultSettings(): Settings {
  return {
    version: 1,
    projectors: withCount([], 2),
    conditions: {
      date: ASSUMED_DATE, time: "21:00", weather: "clear", streetLux: siteDefaults.streetLux, canopyLamps: false,
      wallReflectance: siteDefaults.wallReflectance, wetGround: false,
    },
    tracking: {
      enabled: false, cameraLabel: "", mode: "elsewhere", wallCorners: [[0.1, 0.2], [0.9, 0.2], [0.9, 0.7], [0.1, 0.7]], mirror: true,
      character: "diver", characterScale: 1, maxPeople: 1,
    },
    show: { source: "built-in", playing: true, volume: 0 },
    view: { mode: "preview", hideControls: false, exposure: "eye", testPattern: false },
  };
}
