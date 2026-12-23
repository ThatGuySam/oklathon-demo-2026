import { describe, expect, test } from "bun:test";
import {
  CONTRAST_LEVELS, RATING_FLOORS, defaultSite, largestPicture, moonPosition, pictureLight, projectorLux, siteDefaults, skyLight, sunPosition,
  sunTimes, verdict, wallLux, wallReflectance,
} from "./index";
import { shadowReach, sunlitGroundShare } from "./ambient";
import { exampleConditions, exampleRow, exampleSpec } from "./example";
import { daylight } from "./sky-table";
import { localToUtc } from "./time";

const at = (date: string, time: string) => ({ ...exampleConditions, date, time });
const OBLIQUITY = 23.44;

function highestSun(date: string): number {
  let best = -90;
  for (let minute = 12 * 60; minute < 14 * 60 + 30; minute++) {
    const time = `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;
    best = Math.max(best, sunPosition(date, time).elevation);
  }
  return best;
}

describe("sun", () => {
  // These follow from latitude and the tilt of the Earth alone.
  test("noon height matches latitude and season", () => {
    const equator = 90 - defaultSite.latitude;
    expect(Math.abs(highestSun("2027-06-21") - (equator + OBLIQUITY))).toBeLessThan(0.1);
    expect(Math.abs(highestSun("2027-12-21") - (equator - OBLIQUITY))).toBeLessThan(0.1);
    expect(Math.abs(highestSun("2027-03-20") - equator)).toBeLessThan(0.5);
  });
  test("direction uses X east, Y up, Z south", () => {
    const [x, y, z] = sunPosition("2027-04-17", "18:00").direction;
    expect(x).toBeLessThan(0);
    expect(y).toBeGreaterThan(0);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    expect(sunPosition("2027-12-21", "12:30").direction[2]).toBeGreaterThan(0);
  });
  test("the sun is far below the horizon at midnight", () => {
    expect(sunPosition("2027-04-17", "00:00").elevation).toBeLessThan(-30);
  });
  test("times come in order, and the sun is on the horizon at sunset", () => {
    const { sunrise, sunset, civilDusk, nauticalDusk } = sunTimes("2027-04-17");
    expect(sunrise < sunset && sunset < civilDusk && civilDusk < nauticalDusk).toBe(true);
    expect(Math.abs(sunPosition("2027-04-17", sunset).elevation)).toBeLessThan(0.6);
    expect(Math.abs(sunPosition("2027-04-17", civilDusk).elevation + 6)).toBeLessThan(0.3);
  });
});

/** U.S. Naval Observatory rise, set and dusk for the building, local clock time. See facts.md, section 2. */
const ALMANAC = [
  ["2026-12-21", "07:36", "12:28", "17:21", "17:50", "18:21", "18:52"],
  ["2027-03-20", "07:34", "13:38", "19:42", "20:07", "20:37", "21:07"],
  ["2027-04-17", "06:55", "13:30", "20:05", "20:31", "21:03", "21:35"],
  ["2027-06-21", "06:15", "13:32", "20:49", "21:19", "21:56", "22:37"],
  ["2027-10-15", "07:36", "13:16", "18:55", "19:21", "19:50", "20:19"],
] as const;

/** Date, time, then elevation and azimuth from the Naval Observatory, then the same from NOAA's calculator code. */
const POSITIONS = [
  ["2026-12-21", "09:00", 13.3, 132.0, 13.28, 131.98],
  ["2026-12-21", "12:00", 30.7, 172.4, 30.74, 172.44],
  ["2026-12-21", "15:00", 21.1, 217.1, 21.07, 217.15],
  ["2026-12-21", "17:00", 3.1, 238.3, 3.13, 238.33],
  ["2026-12-21", "17:40", -4.3, 244.1, -4.17, 244.10],
  ["2026-12-21", "18:10", -9.8, 248.1, -9.79, 248.15],
  ["2027-03-20", "09:00", 16.6, 102.4, 16.64, 102.39],
  ["2027-03-20", "13:00", 53.4, 164.1, 53.44, 164.11],
  ["2027-03-20", "17:00", 31.2, 244.6, 31.16, 244.56],
  ["2027-03-20", "19:00", 7.8, 264.6, 7.77, 264.58],
  ["2027-03-20", "20:00", -4.5, 273.3, -4.47, 273.34],
  ["2027-04-17", "09:00", 24.4, 94.4, 24.45, 94.42],
  ["2027-04-17", "13:00", 64.2, 163.0, 64.23, 163.03],
  ["2027-04-17", "17:00", 36.4, 255.9, 36.42, 255.90],
  ["2027-04-17", "19:00", 12.2, 274.5, 12.23, 274.54],
  ["2027-04-17", "20:00", 0.6, 283.1, 0.57, 283.09],
  ["2027-04-17", "20:30", -5.8, 287.5, -5.73, 287.53],
  ["2027-04-17", "21:00", -11.5, 292.2, -11.50, 292.21],
  ["2027-06-21", "09:00", 30.8, 81.7, 30.75, 81.68],
  ["2027-06-21", "13:00", 76.1, 147.9, 76.12, 147.90],
  ["2027-06-21", "17:00", 43.7, 269.7, 43.71, 269.70],
  ["2027-06-21", "20:00", 8.1, 293.1, 8.14, 293.12],
  ["2027-06-21", "21:00", -2.8, 301.6, -2.69, 301.60],
  ["2027-10-15", "09:00", 15.5, 112.8, 15.54, 112.77],
  ["2027-10-15", "13:00", 45.8, 174.4, 45.76, 174.37],
  ["2027-10-15", "17:00", 21.3, 241.6, 21.27, 241.59],
  ["2027-10-15", "18:30", 4.3, 256.2, 4.31, 256.24],
  ["2027-10-15", "19:00", -1.9, 260.6, -1.68, 260.61],
] as const;

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

describe("almanac", () => {
  for (const [date, sunrise, noon, sunset, civil, nautical, astronomical] of ALMANAC) {
    test(`${date} matches the Naval Observatory within a minute`, () => {
      const times = sunTimes(date);
      const pairs = [[times.sunrise, sunrise], [times.sunset, sunset], [times.civilDusk, civil], [times.nauticalDusk, nautical]] as const;
      for (const [ours, theirs] of pairs) expect(Math.abs(minutes(ours) - minutes(theirs))).toBeLessThanOrEqual(1);
      // Near noon in June the azimuth moves about 0.9 degrees a minute, and the published time is rounded.
      expect(Math.abs(sunPosition(date, noon).azimuth - 180)).toBeLessThan(1);
      expect(Math.abs(sunPosition(date, astronomical).elevation + 18)).toBeLessThan(0.25);
    });
  }
  test.each(POSITIONS)("%s %s sun position", (date, time, usnoUp, usnoAround, noaaUp, noaaAround) => {
    const { elevation, azimuth } = sunPosition(date, time);
    // The two services bend light differently near and below the horizon, by up to 0.22 degrees.
    expect(Math.abs(elevation - usnoUp)).toBeLessThan(usnoUp < 1 ? 0.25 : 0.1);
    expect(Math.abs(elevation - noaaUp)).toBeLessThan(0.03);
    expect(Math.abs(azimuth - usnoAround)).toBeLessThan(0.1);
    expect(Math.abs(azimuth - noaaAround)).toBeLessThan(0.03);
  });
  test("the moon on 2027-04-17 is 88 percent lit, rises near 16:59 and is highest near 23:16", () => {
    const moon = (time: string) => moonPosition("2027-04-17", time);
    expect((1 + Math.cos((moon("21:00").phaseAngle * Math.PI) / 180)) / 2).toBeCloseTo(0.88, 1);
    expect(moon("16:50").elevation).toBeLessThan(0);
    expect(moon("17:10").elevation).toBeGreaterThan(0);
    expect(Math.abs(moon("23:16").azimuth - 180)).toBeLessThan(2);
  });
});

describe("daylight", () => {
  const near = (value: number, target: number, share: number) => expect(Math.abs(value / target - 1)).toBeLessThan(share);
  test("gives the table's own values, and a log average between them", () => {
    expect(daylight(10, "clear")).toEqual({ total: 11_100, sun: 5290 });
    expect(daylight(-6, "clear").total).toBeCloseTo(3.41, 9);
    expect(daylight(90, "overcast").total).toBe(21_300);
    expect(daylight(-40, "clear").total).toBe(0.000645);
    near(daylight(-5.5, "clear").total, Math.sqrt(10.4 * 3.41), 1e-9);
  });
  test("low clear sun is no longer as bright as the simple formula said", () => {
    // The first draft gave about 13,900 lux at 10 degrees and 6,400 at 5.
    near(daylight(5, "clear").total, 4540, 1e-9);
    expect(daylight(0, "clear").total).toBe(759);
  });
  test("more sun height never means less light, and the sun is never more than the total", () => {
    for (const weather of ["clear", "partly", "overcast"] as const) {
      let last = 0;
      for (let h = -18; h <= 90; h += 0.25) {
        const { total, sun } = daylight(h, weather);
        expect(total).toBeGreaterThanOrEqual(last);
        expect(sun).toBeLessThan(total);
        last = total;
      }
    }
  });
  test("agrees with twilight measured by Kishida within a factor of two, under clear, half and middle cloud", () => {
    for (const [h, clear, half, middle] of [[-2, 330, 200, 110], [-4, 51.6, 32.6, 15.8], [-6, 5.2, 3.3, 1.58], [-8, 0.52, 0.33, 0.16]] as const) {
      for (const [weather, measured] of [["clear", clear], ["partly", half], ["overcast", middle]] as const) {
        const ratio = measured / daylight(h, weather).total;
        expect(ratio).toBeGreaterThan(0.5);
        expect(ratio).toBeLessThan(2);
      }
    }
  });
  test("2027-04-17 dusk matches the worked values: about 4.4 lux at 20:30 and 0.012 at 21:00", () => {
    near(skyLight(at("2027-04-17", "20:30")).sky.horizontalLux, 4.4, 0.1);
    near(skyLight(at("2027-04-17", "21:00")).sky.horizontalLux, 0.012, 0.1);
  });
});

describe("clock", () => {
  const utc = (date: string, time: string) => localToUtc(date, time, "America/Chicago");
  const hour = 3_600_000;
  test("daylight time starts on 2027-03-14 and ends on 2027-11-07", () => {
    expect(utc("2027-03-14", "03:00") - utc("2027-03-14", "01:00")).toBe(hour);
    expect(utc("2027-11-07", "02:00") - utc("2027-11-07", "00:00")).toBe(3 * hour);
    expect(utc("2027-11-07", "01:30")).toBe(Date.UTC(2027, 10, 7, 6, 30));
  });
  test("rejects dates and times that do not exist", () => {
    for (const [date, time] of [
      ["2027-03-14", "02:30"],
      ["2027-02-29", "12:00"],
      ["2027-13-01", "12:00"],
      ["2027-04-17", "24:00"],
      ["2027-4-17", "12:00"],
    ] as const) {
      expect(() => sunPosition(date, time)).toThrow(RangeError);
    }
  });
});

describe("wall", () => {
  test("the front wall gets no sun when the sun is north of it", () => {
    expect(sunPosition("2027-06-21", "07:00").elevation).toBeGreaterThan(0);
    expect(wallLux(at("2027-06-21", "07:00"), "front").sun).toBe(0);
  });
  test("the east wall gets sun in the morning and none in the afternoon", () => {
    expect(wallLux(at("2027-04-17", "09:00"), "east").sun).toBeGreaterThan(1000);
    expect(wallLux(at("2027-04-17", "16:00"), "east").sun).toBe(0);
  });
  test("the canopy shades the front wall at midsummer noon but not at midwinter noon", () => {
    expect(wallLux(at("2027-06-21", "13:30"), "front").sun).toBe(0);
    expect(wallLux(at("2027-12-21", "12:30"), "front").sun).toBeGreaterThan(1000);
  });
  test("on 2027-04-17 the sun passes behind the front wall at about 18:29, and the canopy hides it from about 17:04", () => {
    expect(sunPosition("2027-04-17", "18:27").direction[2]).toBeGreaterThan(0);
    expect(sunPosition("2027-04-17", "18:31").direction[2]).toBeLessThan(0);
    expect(wallLux(at("2027-04-17", "17:00"), "front").sun).toBeGreaterThan(0);
    expect(wallLux(at("2027-04-17", "17:10"), "front").sun).toBe(0);
    expect(wallLux(at("2027-04-17", "18:31"), "front").sun).toBe(0);
  });
  test("the ground's shadow grows slowly, so no light jumps when the sun passes behind the wall", () => {
    const front = defaultSite.walls.front;
    // At 19:00 the sun is 12.2 degrees up and 4.5 degrees behind the wall: the canopy, then 8.4 / tan 12.2 x sin 4.5.
    const { direction } = sunPosition("2027-04-17", "19:00");
    expect(shadowReach(direction, { ...front, canopy: null })).toBeCloseTo(3.05, 0);
    expect(shadowReach(direction, front)).toBeCloseTo(2.3 + 3.05, 0);
    expect(sunlitGroundShare(sunPosition("2027-04-17", "13:30").direction, front)).toBe(1);
    expect(sunlitGroundShare(sunPosition("2027-04-17", "21:00").direction, front)).toBe(0);
    for (let minute = 17 * 60 + 5; minute < 19 * 60; minute++) {
      const lux = [minute, minute + 1].map((m) => wallLux(at("2027-04-17", `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`), "front").total);
      expect(lux[1]!).toBeLessThan(lux[0]!);
      expect(lux[1]! / lux[0]!).toBeGreaterThan(0.93);
    }
  });
  test("a wet wall reflects half as much, and the contrast stays the same", () => {
    const wet = { ...exampleConditions, wetGround: true };
    expect(siteDefaults).toMatchObject({ streetLux: 10, wallReflectance: 0.25 });
    expect(wallReflectance(exampleConditions)).toBe(0.25);
    expect(wallReflectance(wet)).toBe(0.125);
    expect(verdict(wet, "front", exampleRow(2)).contrast).toBeCloseTo(verdict(exampleConditions, "front", exampleRow(2)).contrast, 2);
  });
  test("street light is nearly all of the light on the wall late at night", () => {
    const { street, total } = wallLux(at("2027-04-17", "23:00"), "front");
    expect(street / total).toBeGreaterThan(0.98);
  });
  test("no sun at night or under full cloud", () => {
    expect(wallLux(at("2027-04-17", "23:00"), "front").sun).toBe(0);
    expect(wallLux({ ...at("2027-12-21", "12:30"), weather: "overcast" }, "front").sun).toBe(0);
  });
  test("the parts add up, and lamps light only the front", () => {
    const lit = wallLux({ ...exampleConditions, canopyLamps: true }, "front");
    expect(lit.total).toBeCloseTo(lit.sun + lit.sky + lit.street + lit.lamps, 9);
    expect(lit.lamps).toBeGreaterThan(0);
    expect(wallLux({ ...exampleConditions, canopyLamps: true }, "east").lamps).toBe(0);
  });
  test("the sky only gets darker from sunset to night", () => {
    const lux = ["19:00", "20:00", "20:30", "21:00", "21:30", "22:00"].map(
      (time) => skyLight(at("2027-04-17", time)).sky.horizontalLux,
    );
    for (let i = 1; i < lux.length; i++) expect(lux[i]!).toBeLessThan(lux[i - 1]!);
  });
});

describe("projector", () => {
  const [one] = exampleRow(1);
  test("light over the whole image equals the light sent", () => {
    const { white, black, imageWidth, imageHeight, fits } = projectorLux(one!.spec, one!.setup);
    expect(white * imageWidth * imageHeight).toBeCloseTo(20_000 * 0.7, 6);
    expect(white / black).toBeCloseTo(exampleSpec.contrast!, 6);
    expect(imageWidth / imageHeight).toBeCloseTo(1.6, 9);
    expect(fits).toBe(true);
  });
  test("two identical overlapped projectors give twice the light", () => {
    const single = pictureLight("front", [one!]);
    const double = pictureLight("front", [one!, one!]);
    expect(double.white).toBeCloseTo(2 * single.white, 9);
    expect(double.black).toBeCloseTo(2 * single.black, 9);
  });
  test("a soft edge does not make a bright band", () => {
    const row = exampleRow(2);
    expect(pictureLight("front", row).white).toBeCloseTo(projectorLux(row[0]!.spec, row[0]!.setup).white, 6);
  });
  test("reports a lens that cannot reach and an image that is too small", () => {
    expect(projectorLux({ ...exampleSpec, throwMin: 3 }, one!.setup).fits).toBe(false);
    expect(projectorLux(exampleSpec, { ...one!.setup, throwRatio: 3 }).fits).toBe(false);
  });
});

describe("verdict", () => {
  test("ratings change at the published contrast levels", () => {
    expect(Object.values(CONTRAST_LEVELS)).toEqual([7, 15, 50, 80]);
    expect(Object.fromEntries(RATING_FLOORS)).toEqual({ excellent: 50, good: 15, usable: 7, poor: 2 });
    const night = at("2027-04-17", "23:00");
    const text = (lumens: number) => verdict(night, "front", exampleRow(1).map((p) => ({ ...p, spec: { ...p.spec, lumens } })));
    expect(text(20_000).rating).toBe("poor");
    expect(text(400_000)).toMatchObject({ rating: "excellent" });
    expect(text(400_000).text).not.toContain("home cinema");
    expect(text(800_000).text).toContain("home cinema");
  });
  test("the largest usable picture sits exactly on the rating's edge", () => {
    const { width, height, lux } = largestPicture(exampleConditions, "front", { ...exampleSpec, lumens: 5000 }, 0.5, "usable")!;
    const ambient = wallLux(exampleConditions, "front").total;
    expect(lux * width * height).toBeCloseTo(2500, 6);
    expect((lux + ambient) / (lux / exampleSpec.contrast! + ambient)).toBeCloseTo(7, 9);
    expect(largestPicture(exampleConditions, "front", { ...exampleSpec, contrast: 40 }, 0.5, "excellent")).toBeNull();
    const dark = largestPicture({ ...exampleConditions, streetLux: 0.1 }, "front", exampleSpec, 0.5, "usable")!;
    expect(dark.height).toBeCloseTo(defaultSite.walls.front.pictureHeight, 9);
  });
  test("daylight washes out the picture and night improves it", () => {
    const day = verdict(at("2027-04-17", "17:00"), "front", exampleRow(3));
    const night = verdict(at("2027-04-17", "23:00"), "front", exampleRow(3));
    expect(day.rating).toBe("washed out");
    expect(night.contrast).toBeGreaterThan(day.contrast);
    expect(night.earliestGood).toBe(day.earliestGood);
  });
  test("earliestGood is good, and the minute before is not", () => {
    // At the default 10 lux of street light this row never gets to "good".
    expect(verdict(exampleConditions, "front", exampleRow(3)).earliestGood).toBeNull();
    const dim = { ...exampleConditions, streetLux: 5 };
    const { earliestGood } = verdict(dim, "front", exampleRow(3));
    expect(earliestGood).not.toBeNull();
    const [h, m] = earliestGood!.split(":").map(Number);
    const minute = h! * 60 + m! - 1;
    const before = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    expect(["good", "excellent"]).toContain(verdict({ ...dim, time: earliestGood! }, "front", exampleRow(3)).rating);
    expect(["good", "excellent"]).not.toContain(verdict({ ...dim, time: before }, "front", exampleRow(3)).rating);
  });
  test("a dark part is named, and a soft edge beside it is not called faint", () => {
    const [left, right] = exampleRow(2);
    const half = verdict(exampleConditions, "front", [left!, { ...right!, setup: { ...right!.setup, enabled: false } }]);
    expect(half.partlyDark).toBe(true);
    expect(half.warnings).toEqual(["The right half of the wall has no picture."]);
    expect(verdict(exampleConditions, "front", [left!, left!]).warnings).toEqual(["The right half of the wall has no picture."]);
    expect(verdict(exampleConditions, "front", [exampleRow(3)[0]!]).warnings).toEqual(["The right two thirds of the wall have no picture."]);
    expect(verdict(exampleConditions, "front", [exampleRow(3)[1]!]).warnings).toEqual(["The left third of the wall has no picture.", "The right third of the wall has no picture."]);
    expect(verdict(exampleConditions, "front", exampleRow(2))).toMatchObject({ partlyDark: false, warnings: [] });
  });
  test("an image that is too low leaves the top dark", () => {
    const [one] = exampleRow(1);
    const low = { ...one!, setup: { ...one!.setup, target: [one!.setup.target[0], -2, 0] as [number, number, number] } };
    expect(verdict(exampleConditions, "front", [low]).warnings[0]).toMatch(/^The top [\d.]+ m of the wall has no picture\.$/);
  });
  test("the rating is for the faintest part, not an average", () => {
    const [left, right] = exampleRow(2);
    const weak = { ...right!, spec: { ...right!.spec, lumens: 3000 } };
    const both = verdict(exampleConditions, "front", [left!, weak]), alone = verdict(exampleConditions, "front", [weak]);
    expect(verdict(exampleConditions, "front", [left!]).rating).toBe("usable");
    expect(both.contrast).toBeCloseTo(alone.contrast, 1);
    expect(both.rating).toBe("poor");
    expect(both.partlyDark).toBe(false);
    expect(both.warnings[0]).toContain("faintest on the right half of the wall");
  });
  test("with the canopy lamps on, turning them off comes first", () => {
    const lit = { ...exampleConditions, canopyLamps: true };
    const { text } = verdict(lit, "front", exampleRow(2));
    expect(text).toContain("Turn off the canopy lamps first.");
    expect(text).not.toContain("less street light");
    expect(verdict(exampleConditions, "front", exampleRow(2)).text).not.toContain("lamps");
  });
  test("no projector gives a plain answer", () => {
    expect(verdict(exampleConditions, "front", [])).toMatchObject({ contrast: 1, rating: "washed out", earliestGood: null });
  });
});
