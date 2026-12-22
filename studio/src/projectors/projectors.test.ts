import { describe, expect, test } from "bun:test";
import type { ProjectorSetup, ProjectorSpec } from "../shared/types";
import { customProjector, findProjector, parseCatalogue, projectors, resolveSpec, specProblems } from "./index";

function setup(spec: string, custom?: Partial<ProjectorSpec>): ProjectorSetup {
  return {
    id: "p1",
    spec,
    ...(custom ? { custom } : {}),
    enabled: true,
    wall: "front",
    position: [14, 2, 20],
    target: [14, 4, 0],
    throwRatio: 1.5,
    lightLoss: 0.7,
    slice: [0, 1],
    overlap: 0,
    displayId: null,
    displayLabel: "",
    corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
  };
}

const sourced = (id: string): ProjectorSpec =>
  customProjector({ id, sources: [{ url: "https://example.com/spec", read: "2026-12-22" }] });

describe("built-in list", () => {
  test("every entry can be found by id", () => {
    for (const spec of projectors) expect(findProjector(spec.id)).toBe(spec);
  });
  test("an unknown id gives undefined", () => {
    expect(findProjector("no-such-projector")).toBeUndefined();
  });
  test("accepts a sourced entry", () => {
    expect(parseCatalogue([sourced("a")])).toHaveLength(1);
  });
  test("rejects an entry with no source", () => {
    expect(() => parseCatalogue([customProjector({ id: "a" })])).toThrow("no source");
  });
  test("rejects a repeated id and the reserved id", () => {
    expect(() => parseCatalogue([sourced("a"), sourced("a")])).toThrow("used twice");
    expect(() => parseCatalogue([sourced("custom")])).toThrow("reserved");
  });
});

describe("resolveSpec", () => {
  test("applies custom values and keeps the rest", () => {
    const spec = resolveSpec(setup("custom", { lumens: 12_000, throwMin: 0.8 }));
    expect(spec.lumens).toBe(12_000);
    expect(spec.throwMin).toBe(0.8);
    expect(spec.width).toBe(1920);
    expect(spec.lumensBasis).toBe("user");
  });
  test("a value left undefined does not erase the example", () => {
    expect(customProjector({ lumens: undefined }).lumens).toBe(20_000);
  });
  test("does not change the shared example", () => {
    resolveSpec(setup("custom", { lumens: 5_000 }));
    expect(customProjector().lumens).toBe(20_000);
  });
  test("explains an unknown id", () => {
    expect(() => resolveSpec(setup("nope"))).toThrow('No projector has the id "nope"');
  });
  test("explains an impossible value", () => {
    expect(() => resolveSpec(setup("custom", { lumens: -5 }))).toThrow("Brightness in lumens is -5");
  });
});

describe("specProblems", () => {
  const bad: [string, Partial<Record<keyof ProjectorSpec, unknown>>, string][] = [
    ["text for lumens", { lumens: "20000" }, "must be a number"],
    ["infinite lumens", { lumens: Infinity }, "must be a number"],
    ["part of a pixel", { width: 1920.5 }, "whole number"],
    ["reversed throw", { throwMin: 3, throwMax: 2 }, "larger than the longest"],
    ["shift typed as a percent", { shiftV: 50 }, "fraction from the centre"],
    ["zero contrast", { contrast: 0 }, "Contrast"],
    ["unknown light source", { light: "candle" }, "light source"],
    ["empty id", { id: " " }, "id is missing"],
    ["date that does not exist", { sources: [{ url: "https://example.com", read: "2026-02-30" }] }, "date it was read"],
    ["address without https", { sources: [{ url: "example.com", read: "2026-12-22" }] }, "full web address"],
  ];
  for (const [name, change, reason] of bad) {
    test(`rejects ${name}`, () => {
      const problems = specProblems({ ...customProjector(), ...change });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(reason);
    });
  }
  test("accepts unknown optional numbers as null", () => {
    expect(specProblems(customProjector())).toEqual([]);
  });
  test("handles a value that is not an object", () => {
    expect(specProblems(null)).toHaveLength(1);
  });
});
