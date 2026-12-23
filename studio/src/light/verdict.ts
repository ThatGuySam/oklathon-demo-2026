import type { Conditions, ProjectorSpec, Wall } from "../shared/types";
import { wallLux } from "./ambient";
import { FALLBACK_CONTRAST, pictureLight, type Projector } from "./projector";
import { defaultSite } from "./site";
import { minutesToTime } from "./time";

export type Rating = "washed out" | "poor" | "usable" | "good" | "excellent";

/**
 * The four levels of ANSI/INFOCOMM 3M-2011, "Projected Image System Contrast Ratio", read as restated by Draper and
 * AV Interactive. Its successor, ANSI/AVIXA V201.01:2021, keeps four levels, but its ratios are behind a paywall and
 * were not read. Both were written mostly for rooms and screens. No contrast standard for buildings was found.
 */
export const CONTRAST_LEVELS = {
  /** People can make out pictures and text. */
  passiveViewing: 7,
  /** People can read detail. */
  basicDecisions: 15,
  /** People can see the finest detail. */
  analyticalDecisions: 50,
  /** Home cinema and screening rooms. */
  fullMotionVideo: 80,
} as const;

/** Lowest contrast for each rating. The names are ours. The numbers are the standard's levels, except the one for "poor". */
export const RATING_FLOORS: [Rating, number][] = [
  ["excellent", CONTRAST_LEVELS.analyticalDecisions],
  ["good", CONTRAST_LEVELS.basicDecisions],
  ["usable", CONTRAST_LEVELS.passiveViewing],
  // Not from a standard. AV Interactive reports that most ordinary front projection measured 2:1 to 10:1.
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
  excellent: "The picture will look strong, with fine detail and deep blacks.",
};
const CINEMA = "The picture will have the contrast of a home cinema.";

/**
 * The biggest full image one projector can make on this wall and still reach a rating, in metres. It is never bigger
 * than the wall picture, so on a dark wall `lux` can be more than the rating needs. Null when stray light and
 * the projector's own black level rule the rating out at any size.
 */
export function largestPicture(
  conditions: Conditions,
  wall: Wall,
  spec: ProjectorSpec,
  lightLoss: number,
  rating: Rating,
): { width: number; height: number; lux: number } | null {
  const floor = RATING_FLOORS.find(([name]) => name === rating)?.[1] ?? 1;
  const ambient = wallLux(conditions, wall).total;
  // Solves (lux + ambient) / (lux / own + ambient) = floor for lux.
  const own = spec.contrast ?? FALLBACK_CONTRAST;
  if (own <= floor) return null;
  const needed = (ambient * (floor - 1)) / (1 - floor / own);
  const aspect = spec.width / spec.height;
  const lumens = spec.lumens * lightLoss;
  const { width: wallWidth, pictureHeight } = defaultSite.walls[wall];
  const width = Math.min(Math.sqrt((lumens * aspect) / needed), wallWidth, pictureHeight * aspect);
  return { width, height: width / aspect, lux: (lumens * aspect) / width ** 2 };
}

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
  return { contrast, rating, earliestGood, text: (contrast >= CONTRAST_LEVELS.fullMotionVideo ? CINEMA : SENTENCES[rating]) + next };
}
