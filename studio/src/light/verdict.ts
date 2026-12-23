import type { Conditions, ProjectorSpec, Wall } from "../shared/types";
import { wallLux } from "./ambient";
import { COLUMN_COUNT, FALLBACK_CONTRAST, partName, runs, wallParts, type Projector } from "./projector";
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

/** The most stray light that still leaves this contrast on every lit piece of wall. */
function lightLimit(lit: { white: number; black: number }[], contrast: number): number {
  let limit = Infinity;
  for (const { white, black } of lit) limit = Math.min(limit, (white - contrast * black) / (contrast - 1));
  return limit;
}

/** First minute from noon to midnight that is good or better on all of the picture, or null. */
function findEarliestGood(conditions: Conditions, wall: Wall, lit: { white: number; black: number }[]): string | null {
  const limit = lightLimit(lit, RATING_FLOORS.find(([name]) => name === "good")![1]);
  const isGood = (minute: number) => wallLux({ ...conditions, time: minutesToTime(minute) }, wall).total <= limit;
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

/** Rounded down, so 6.96 does not read as 7 beside "poor". */
export function shownContrast(contrast: number): string {
  if (!Number.isFinite(contrast)) return "over 100,000";
  return (contrast < 10 ? Math.floor(contrast * 10) / 10 : Math.floor(contrast)).toLocaleString("en-US");
}

export interface Verdict {
  /** For the weakest part of the picture, not an average. */
  contrast: number;
  rating: Rating;
  /** When all of the picture is good. Parts with no picture do not count. */
  earliestGood: string | null;
  /** True when part of the wall has no picture. */
  partlyDark: boolean;
  /** One plain sentence for each dark or much fainter part. */
  warnings: string[];
  /** What the rating means and what to do next. */
  summary: string;
  /** The warnings and the summary together. */
  text: string;
}

export function verdict(conditions: Conditions, wall: Wall, projectors: Projector[]): Verdict {
  const { lit, dark, fits } = wallParts(wall, projectors);
  const light = wallLux(conditions, wall);
  if (lit.length === 0) {
    const text = "No projector light reaches this wall.";
    return { contrast: 1, rating: rate(1), earliestGood: null, partlyDark: true, warnings: [], summary: text, text };
  }
  const weakest = (stray: number) => lit.reduce((low, cell) => Math.min(low, contrastOf(cell, stray)), Infinity);
  const contrast = weakest(light.total);
  const rating = rate(contrast);
  const enough = rating === "good" || rating === "excellent";
  const earliestGood = findEarliestGood(conditions, wall, lit);
  const warnings = [...dark, ...faintParts(wall, lit, light.total)];

  let next = "";
  if (!fits) next = " A projector does not fit its part of the wall, so check its placement.";
  if (!enough) {
    const unlit = weakest(light.total - light.lamps);
    if (light.lamps > 0 && unlit > contrast * 1.05) {
      next += ` Turn off the canopy lamps first. That alone makes it ${shownContrast(unlit)} to 1, ${rate(unlit)}.`;
    } else if (light.lamps > 0) {
      next += " Turn off the canopy lamps for the show.";
    } else if (earliestGood === null) {
      next += " It will not look good before midnight without more projector light or less street light.";
    } else if (earliestGood > conditions.time) next += ` It should look good from ${earliestGood}.`;
  }
  const lead = dark.length > 0 ? `The rest is ${rating}. ` : "";
  const summary = lead + (contrast >= CONTRAST_LEVELS.fullMotionVideo ? CINEMA : SENTENCES[rating]) + next;
  return { contrast, rating, earliestGood, partlyDark: dark.length > 0, warnings, summary, text: [...warnings, summary].join(" ") };
}

/** Names the faintest part when it is clearly fainter than the best one. */
function faintParts(wall: Wall, lit: { across: number; up: number; white: number; black: number }[], stray: number): string[] {
  const pieces = lit.map((cell) => ({ ...cell, contrast: contrastOf(cell, stray) }));
  const low = Math.min(...pieces.map((p) => p.contrast)), high = Math.max(...pieces.map((p) => p.contrast));
  if (!(high > low * 1.5 || (high > low * 1.15 && rate(high) !== rate(low)))) return [];
  const faint = pieces.filter((p) => p.contrast < Math.sqrt(low * high));
  const columns = new Set(faint.map((p) => Math.floor(p.across * COLUMN_COUNT)));
  const names = runs(COLUMN_COUNT, (i) => columns.has(i)).map(([from, to]) => partName(wall, from, to));
  // When the whole width is faint somewhere, the difference is between high and low on the wall.
  const middle = faint.reduce((sum, p) => sum + p.up, 0) / faint.length;
  const place = names.length === 1 && names[0] === "the wall" ? `${middle > 0.5 ? "the top" : "the bottom"} of the wall` : names.join(" and ");
  return [`The picture is faintest on ${place}: ${shownContrast(low)} to 1 there, and up to ${shownContrast(high)} to 1 elsewhere.`];
}
