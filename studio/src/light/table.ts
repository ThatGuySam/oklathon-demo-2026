// Prints the tables in docs/research/projectors/memo.md: bun src/light/table.ts
import { findProjector, projectors } from "../projectors";
import type { ProjectorSpec } from "../shared/types";
import { withCount } from "../renderer/defaults";
import { LIGHT_SHARE, exampleConditions, usualShare as share } from "./example";
import { defaultSite, largestPicture, pictureLight, projectorLux, sunPosition, sunTimes, verdict, wallLux, RATING_FLOORS, type Projector } from "./index";

/** Side by side on the front wall, placed by the same code as the app's One, Two and Three buttons, so the memo and the app agree. */
const rowOf = (spec: ProjectorSpec, count: 1 | 2 | 3, lightLoss: number): Projector[] => {
  const [first] = withCount([], 1);
  return withCount([{ ...first!, spec: spec.id, throwRatio: spec.throwMin, lightLoss }], count).map((setup) => ({ spec, setup }));
};
const COUNTS = [1, 2, 3] as const;

/** Share of full light on 100-120 V, only where the maker states it. 0 means the maker lists 200-240 V only. See each model's notes and sources. */
const ON_120_V: Record<string, number> = {
  "panasonic-pt-rz21k": 1 / 2,
  "panasonic-pt-rz31k": 1 / 3,
  "panasonic-pt-rq35k": 1 / 3,
  "barco-udm-4k22": 0.7,
  "epson-eb-l30000u": 0.3,
  "epson-eb-pu2220b": 0.6,
  "barco-hdx-w20-flex": 0,
  "christie-griffyn-4k32-rgb": 0,
};

const model = (id: string): ProjectorSpec => {
  const spec = findProjector(id);
  if (!spec) throw new Error(`${id} is not in projectors.json.`);
  return spec;
};
const nameOf = (spec: ProjectorSpec) => spec.model.replace(/ \(.*/, "");
const row = (cells: (string | number)[]) => console.log(`| ${cells.join(" | ")} |`);
const table = (title: string, heads: string[]) => {
  console.log(`\n### ${title}\n`);
  row(heads);
  row(heads.map(() => "---"));
};
const dimmed = (spec: ProjectorSpec, by: number): ProjectorSpec => ({ ...spec, lumens: spec.lumens * by });

const [small, large, borrowed] = [model("panasonic-pt-rz21k"), model("panasonic-pt-rz31k"), model("epson-eb-2250u")];
const setups: [string, ReturnType<typeof rowOf>][] = [
  ...[small, large].flatMap((spec) => COUNTS.map((n): [string, ReturnType<typeof rowOf>] => [`${n} × ${nameOf(spec)}`, rowOf(spec, n, share(spec))])),
  [`1 × ${nameOf(borrowed)}`, rowOf(borrowed, 1, share(borrowed))],
];
const evening = (time: string, streetLux = exampleConditions.streetLux) => ({ ...exampleConditions, time, streetLux });
const cell = (time: string, projectorsOn: ReturnType<typeof rowOf>, streetLux?: number) => {
  const { contrast, rating } = verdict(evening(time, streetLux), "front", projectorsOn);
  // Rounded down, so 14.96 does not print as 15.0 beside "usable".
  return `${(Math.floor(contrast * 10) / 10).toFixed(1)} ${rating}`;
};

console.log(exampleConditions, sunTimes(exampleConditions.date), LIGHT_SHARE);

table("Evening", ["Time", "Sun height", "Light on wall, lux", ...setups.map(([name]) => name)]);
for (const time of ["17:00", "18:00", "19:00", "20:00", "20:30", "21:00", "22:00", "23:00"]) {
  const { elevation } = sunPosition(exampleConditions.date, time);
  const ambient = wallLux(evening(time), "front").total;
  row([time, `${elevation.toFixed(1)}°`, ambient >= 100 ? Math.round(ambient) : ambient.toFixed(1), ...setups.map(([, p]) => cell(time, p))]);
}

/** First minute from 17:00 that reaches a rating's floor. */
function firstTime(projectorsOn: ReturnType<typeof rowOf>, floor: number): string {
  for (let m = 17 * 60; m < 24 * 60; m++) {
    if (verdict(evening(clock(m)), "front", projectorsOn).contrast >= floor) return clock(m);
  }
  return "never";
}
let sunny = 17 * 60;
const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
while (wallLux(evening(clock(sunny)), "front").sun > 0) sunny++;
console.log(`\nFirst minute with no direct sun under the canopy: ${clock(sunny)}`);
table("Setups", ["Setup", "Image each", "Lens to wall", "Projector light on wall", "Usable from", "Good from"]);
const floorOf = (name: string) => RATING_FLOORS.find(([rating]) => rating === name)![1];
for (const [name, p] of setups) {
  const one = projectorLux(p[0]!.spec, p[0]!.setup);
  row([name, `${one.imageWidth.toFixed(1)} × ${one.imageHeight.toFixed(1)} m`, `${one.distance.toFixed(1)} m`, `${pictureLight("front", p).white.toFixed(0)} lux`, firstTime(p, floorOf("usable")), firstTime(p, floorOf("good"))]);
}

table("Street light at 22:00", ["Street light", ...setups.map(([name]) => name)]);
for (const lux of [2, 5, 10, 25]) row([`${lux} lux`, ...setups.map(([, p]) => cell("22:00", p, lux))]);

table("Big models at 22:00, full power and 120 V", ["Model", "Rated lumens", "One", "Two", "Three", "Lumens on 120 V", "Three on 120 V"]);
for (const spec of projectors.filter(({ lumens }) => lumens >= 19_000)) {
  const low = ON_120_V[spec.id];
  row([
    `${spec.brand} ${nameOf(spec)}`, `${spec.lumens.toLocaleString("en-US")} ${spec.lumensBasis}`,
    ...COUNTS.map((n) => cell("22:00", rowOf(spec, n, share(spec)))),
    low === undefined ? "less, no figure" : low === 0 ? "does not run" : Math.round(spec.lumens * low).toLocaleString("en-US"),
    low ? cell("22:00", rowOf(dimmed(spec, low), 3, share(spec))) : "-",
  ]);
}

table("Rated lumens each needs at 22:00, 65% of light arriving", ["Projectors", "Usable", "Good"]);
for (const n of COUNTS) {
  // Contrast rises with lumens, so halve the gap until it is found.
  const need = (floor: number) => {
    let low = 0, high = 1e6;
    for (let i = 0; i < 40; i++) {
      const mid = (low + high) / 2;
      if (verdict(evening("22:00"), "front", rowOf({ ...large, lumens: mid }, n, LIGHT_SHARE.newerLaser)).contrast >= floor) high = mid;
      else low = mid;
    }
    return (Math.ceil(high / 100) * 100).toLocaleString("en-US");
  };
  row([n, need(floorOf("usable")), need(floorOf("good"))]);
}

table(`Largest picture from one ${nameOf(borrowed)} at 22:00`, ["Street light", "Usable (7:1)", "Good (15:1)", "Light at the usable size"]);
for (const lux of [2, 5, 10, 25]) {
  const [usable, good] = (["usable", "good"] as const).map((r) => largestPicture(evening("22:00", lux), "front", borrowed, share(borrowed), r));
  const size = (p: typeof usable) => (p ? `${p.width.toFixed(1)} × ${p.height.toFixed(1)} m` : "none");
  row([`${lux} lux`, size(usable), size(good), `${usable?.lux.toFixed(0)} lux`]);
}
const limit = largestPicture(evening("22:00"), "front", borrowed, share(borrowed), "usable")!;
console.log(`\nAt 10 lux: ${limit.width.toFixed(2)} × ${limit.height.toFixed(2)} m, ${((100 * limit.width) / defaultSite.walls.front.width).toFixed(0)}% of the wall's width, lens ${(limit.width * borrowed.throwMin).toFixed(1)} to ${(limit.width * borrowed.throwMax).toFixed(1)} m away.`);
