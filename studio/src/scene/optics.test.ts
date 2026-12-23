import { describe, expect, test } from "bun:test";
import type { Corners, ProjectorSetup, ProjectorSpec } from "../shared/types";
import { LENGTH, PICTURE_H, STEM_DEPTH, canopyLamps, onWall, openings, stems, wallNormal } from "./geometry";
import {
  apply, beam, blendWeight, canopyOpenSky, cornersFromPosition, exposureFor, invert, lampCandela, lampLux, squareToQuad,
  toRaster, usableCorners, whiteLux,
} from "./optics";

const spec: ProjectorSpec = {
  id: "t", brand: "T", model: "T", lumens: 20000, lumensBasis: "user", width: 1920, height: 1200, contrast: 1000, light: "laser",
  throwMin: 1, throwMax: 2, shiftV: 0, shiftH: 0, outdoorRated: false, noiseDb: null, watts: null, weightKg: null, sources: [],
};
const setup: ProjectorSetup = {
  id: "p1", spec: "t", enabled: true, wall: "front", position: [LENGTH / 2, PICTURE_H / 2, 30], target: [LENGTH / 2, PICTURE_H / 2, 0],
  throwRatio: 1, lightLoss: 0.7, slice: [0, 1], overlap: 0, displayId: null, displayLabel: "", corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
};

describe("projector light", () => {
  test("lux at the image centre is lumens over image area", () => {
    const lux = whiteLux(beam(spec, setup), [LENGTH / 2, PICTURE_H / 2, 0], [0, 0, 1]);
    expect(lux).toBeCloseTo((20000 * 0.7) / (30 * (30 / 1.6)), 6);
  });

  test("lux summed over the whole image gives back the lumens, also with lens shift", () => {
    const b = beam(spec, { ...setup, position: [5, 2, 30], target: [14, 6, 0] });
    let sum = 0;
    const step = 0.1;
    for (let x = -30; x < 60; x += step) for (let y = -30; y < 40; y += step) sum += whiteLux(b, [x, y, 0], [0, 0, 1]) * step * step;
    expect(sum / 14000).toBeCloseTo(1, 2);
  });

  test("twice the distance gives a quarter of the light", () => {
    const near = whiteLux(beam(spec, setup), [LENGTH / 2, PICTURE_H / 2, 0], [0, 0, 1]);
    const far = whiteLux(beam(spec, { ...setup, position: [LENGTH / 2, PICTURE_H / 2, 60] }), [LENGTH / 2, PICTURE_H / 2, 0], [0, 0, 1]);
    expect(near / far).toBeCloseTo(4, 6);
  });

  test("nothing lands behind the lens or outside the image", () => {
    const b = beam(spec, setup);
    expect(toRaster(b, [0, 0, 40])).toBeNull();
    expect(whiteLux(b, [LENGTH / 2 + 16, 4, 0], [0, 0, 1])).toBe(0);
  });
});

describe("soft edges", () => {
  test("two neighbours add up to one everywhere", () => {
    const a = { slice: [0, 0.5] as [number, number], overlap: 0.12 };
    const b = { slice: [0.5, 1] as [number, number], overlap: 0.12 };
    for (let u = 0; u <= 1; u += 0.001) expect(blendWeight(a, u) + blendWeight(b, u)).toBeCloseTo(1, 9);
  });
});

describe("corners", () => {
  const corners: Corners = [[0.1, 0.05], [0.93, 0.12], [0.88, 0.97], [0.04, 0.8]];

  test("the warp puts the square's corners exactly on the chosen corners, and back", () => {
    const m = squareToQuad(corners)!;
    const back = invert(m)!;
    ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).forEach(([x, y], i) => {
      const at = apply(m, x, y);
      expect(at[0]).toBeCloseTo(corners[i]![0], 9);
      expect(at[1]).toBeCloseTo(corners[i]![1], 9);
      const again = apply(back, ...at);
      expect(again[0]).toBeCloseTo(x, 9);
      expect(again[1]).toBeCloseTo(y, 9);
    });
  });

  test("the warp is a true homography: a point on the wall lands where the lens sends it", () => {
    const shifted = { ...setup, position: [6, 2, 32] as [number, number, number], target: [15, 5, 0] as [number, number, number] };
    const m = squareToQuad(cornersFromPosition(spec, shifted)!)!;
    const seen = toRaster(beam(spec, shifted), onWall("front", 0.3 * LENGTH, STEM_DEPTH, 0.4 * PICTURE_H))!;
    const at = apply(m, 0.3, 0.6);
    expect(at[0]).toBeCloseTo((seen[0] + 1) / 2, 9);
    expect(at[1]).toBeCloseTo((1 - seen[1]) / 2, 9);
  });

  test("crossed corners are refused", () => {
    expect(usableCorners(corners)).toBe(true);
    expect(usableCorners([corners[1], corners[0], corners[2], corners[3]])).toBe(false);
  });
});

describe("building light", () => {
  test("canopy lamps average the requested lux", () => {
    const candela = lampCandela(20);
    let sum = 0;
    // Finer than the grid in optics.ts and not a multiple of it, so the two cannot share a sampling error.
    const n = 1000, m = 90;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const p = onWall("front", ((i + 0.5) / n) * LENGTH, 0, ((j + 0.5) / m) * 7.09);
      for (const lamp of canopyLamps()) sum += candela * lampLux(lamp, p, wallNormal("front"));
    }
    expect(sum / (n * m) / 20).toBeCloseTo(1, 1);
  });

  test("the canopy hides more sky higher up the wall", () => {
    expect(canopyOpenSky(0)).toBeGreaterThan(canopyOpenSky(5));
    expect(canopyOpenSky(7.09)).toBe(0);
  });

  test("the eye adapts but bright scenes still look brighter, and the camera is fixed", () => {
    expect(exposureFor("eye", 3000) * 3000).toBeGreaterThan(exposureFor("eye", 1) * 1);
    expect(exposureFor("camera", 3000)).toBe(exposureFor("camera", 1));
  });

  test("geometry matches show/geometry.py", () => {
    expect(LENGTH).toBeCloseTo(29.2608, 4);
    expect(stems()).toHaveLength(24);
    expect(openings("front")).toHaveLength(14);
    expect(openings("east")).toHaveLength(2);
  });
});
