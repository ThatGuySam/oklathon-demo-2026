import type { Conditions, Wall } from "../shared/types";
import { wallLux } from "./ambient";
import { pictureLight, type Projector } from "./projector";
import { minutesToTime } from "./time";

export type Rating = "washed out" | "poor" | "usable" | "good" | "excellent";

/** Lowest contrast for each rating. Not checked against a standard yet. See docs/research/lighting/memo.md. */
export const RATING_FLOORS: [Rating, number][] = [
  ["excellent", 50],
  ["good", 15],
  ["usable", 7],
  ["poor", 2],
];

export function rate(contrast: number): Rating {
  return RATING_FLOORS.find(([, floor]) => contrast >= floor)?.[0] ?? "washed out";
}

const contrastOf = (light: { white: number; black: number }, ambient: number) => {
  const floor = light.black + ambient;
  if (floor > 0) return (light.white + ambient) / floor;
  return light.white > 0 ? Infinity : 1;
};

/** First minute from noon to midnight that is good or better, or null. */
function findEarliestGood(conditions: Conditions, wall: Wall, light: { white: number; black: number }): string | null {
  const good = RATING_FLOORS.find(([name]) => name === "good")![1];
  const isGood = (minute: number) =>
    contrastOf(light, wallLux({ ...conditions, time: minutesToTime(minute) }, wall).total) >= good;
  const step = 5;
  const last = 24 * 60 - 1;
  for (let minute = 12 * 60; minute <= last; minute += step) {
    if (!isGood(minute)) continue;
    let first = minute;
    while (first > 12 * 60 && first > minute - step + 1 && isGood(first - 1)) first--;
    return minutesToTime(first);
  }
  return null;
}

const SENTENCES: Record<Rating, string> = {
  "washed out": "The wall is too bright. People will barely see the picture.",
  poor: "People will see the picture, but it will look faint and grey.",
  usable: "The picture is clear enough for bold shapes and big text. Dark scenes will look grey.",
  good: "The picture will look good.",
  excellent: "The picture will look bright, with deep blacks.",
};

export function verdict(
  conditions: Conditions,
  wall: Wall,
  projectors: Projector[],
): { contrast: number; rating: Rating; earliestGood: string | null; text: string } {
  const light = pictureLight(wall, projectors);
  const contrast = contrastOf(light, wallLux(conditions, wall).total);
  const rating = rate(contrast);
  if (light.white <= 0) {
    return { contrast, rating, earliestGood: null, text: "No projector light reaches this wall." };
  }

  const earliestGood = findEarliestGood(conditions, wall, light);
  let next = "";
  if (!light.fits) next = " A projector does not fit its part of the wall, so check its placement.";
  else if (rating !== "good" && rating !== "excellent") {
    if (earliestGood === null) next = " It will not look good before midnight without more projector light or less street light.";
    else if (earliestGood > conditions.time) next = ` It should look good from ${earliestGood}.`;
  }
  return { contrast, rating, earliestGood, text: SENTENCES[rating] + next };
}
