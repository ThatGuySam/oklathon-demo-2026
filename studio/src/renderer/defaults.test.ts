import { expect, test } from "bun:test";
import { verdict } from "../light";
import { resolveSpec } from "../projectors";
import type { Corners, ProjectorSetup } from "../shared/types";
import { cornersMovedByHand, defaultSettings, keepHandCorners, layoutOf, placeForSlice, withCount } from "./defaults";
import { SILENCE_MS, liveMessage, type FrameMessage } from "./link";

const byHand: Corners = [[0.05, 0.1], [0.9, 0.12], [0.93, 0.9], [0.04, 0.88]];
const rate = (list: ProjectorSetup[]) => {
  const { conditions } = defaultSettings();
  conditions.time = "22:00";
  return verdict(conditions, "front", list.map((setup) => ({ setup, spec: resolveSpec(setup) })));
};

test("three go on the front by default, or two on the front and one on the side", () => {
  const front = withCount([], 3), side = withCount([], 3, "side");
  expect(front.map((p) => p.wall)).toEqual(["front", "front", "front"]);
  expect(front.map((p) => p.slice)).toEqual([[0, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 1]]);
  expect(side.map((p) => p.wall)).toEqual(["front", "front", "east"]);
  expect(side.map((p) => p.slice)).toEqual([[0, 0.5], [0.5, 1], [0, 1]]);
  expect([layoutOf(front), layoutOf(side)]).toEqual(["front", "side"]);
  // The first advice in docs/research/projectors/memo.md.
  const large = withCount([placeForSlice({ ...withCount([], 1)[0]!, spec: "panasonic-pt-rz31k" })], 3);
  expect(rate(large)).toMatchObject({ rating: "good", partlyDark: false, warnings: [] });
});

test("corners moved by hand stay through other edits, and calculated ones follow", () => {
  const [mine] = withCount([], 1);
  expect(cornersMovedByHand(mine!)).toBe(false);
  const lined: ProjectorSetup = { ...mine!, corners: byHand };
  expect(cornersMovedByHand(lined)).toBe(true);
  const model = (p: ProjectorSetup) => placeForSlice({ ...p, spec: "panasonic-pt-rz31k", slice: [0, 0.5] });
  expect(keepHandCorners(lined, model(lined)).corners).toEqual(byHand);
  const followed = keepHandCorners(mine!, { ...mine!, throwRatio: mine!.throwRatio * 1.1 });
  expect(followed.corners).not.toEqual(mine!.corners);
  expect(cornersMovedByHand(followed)).toBe(false);
  expect(withCount([lined], 3, "side")[0]!.corners).toEqual(byHand);
});

test("a number that is half typed does not make the corners look moved", () => {
  const [mine] = withCount([], 1);
  expect(cornersMovedByHand({ ...mine!, custom: { throwMin: 9 } })).toBe(false);
  expect(withCount([{ ...mine!, custom: { throwMin: 9 } }], 2)).toHaveLength(2);
});

test("new projectors get ids that nobody has", () => {
  const [mine] = withCount([], 1);
  const ids = withCount([{ ...mine!, id: "projector-2" }], 3).map((p) => p.id);
  expect(new Set(ids).size).toBe(3);
});

test("players and a black or white picture go when the control window is silent", () => {
  const message: FrameMessage = { time: 1, playing: true, people: [{ id: 1, joints: [], wall: [], seenMs: 0 }], play: { fish: [], bubbles: [], ripples: [], time: 0 }, flash: "black" };
  expect(liveMessage(message, 1000, 1000 + SILENCE_MS)).toMatchObject({ people: message.people, flash: "black" });
  expect(liveMessage(message, 1000, 1001 + SILENCE_MS)).toEqual({ people: [], play: null, flash: null });
  expect(liveMessage(null, -Infinity, 0)).toEqual({ people: [], play: null, flash: null });
});
