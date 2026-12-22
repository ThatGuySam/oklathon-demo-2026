import { describe, expect, test } from "bun:test";
import { defaultSite, pictureLight, projectorLux, skyLight, sunPosition, sunTimes, verdict, wallLux } from "./index";
import { exampleConditions, exampleRow, exampleSpec } from "./example";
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
  // These follow from latitude and the tilt of the Earth. They do not replace an almanac.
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
  test.todo("matches NOAA or almanac values for Oklahoma City on four dates, one in April 2027", () => {});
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
  test("daylight washes out the picture and night improves it", () => {
    const day = verdict(at("2027-04-17", "17:00"), "front", exampleRow(3));
    const night = verdict(at("2027-04-17", "23:00"), "front", exampleRow(3));
    expect(day.rating).toBe("washed out");
    expect(night.contrast).toBeGreaterThan(day.contrast);
    expect(night.earliestGood).toBe(day.earliestGood);
  });
  test("earliestGood is good, and the minute before is not", () => {
    const { earliestGood } = verdict(exampleConditions, "front", exampleRow(3));
    expect(earliestGood).not.toBeNull();
    const [h, m] = earliestGood!.split(":").map(Number);
    const minute = h! * 60 + m! - 1;
    const before = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    expect(["good", "excellent"]).toContain(verdict({ ...exampleConditions, time: earliestGood! }, "front", exampleRow(3)).rating);
    expect(["good", "excellent"]).not.toContain(verdict({ ...exampleConditions, time: before }, "front", exampleRow(3)).rating);
  });
  test("no projector gives a plain answer", () => {
    expect(verdict(exampleConditions, "front", [])).toMatchObject({ contrast: 1, rating: "washed out", earliestGood: null });
  });
});
