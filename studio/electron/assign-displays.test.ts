import { describe, expect, test } from "bun:test";
import { type AssignInput, assignDisplays, findReturned, type PlacedDisplay } from "./assign-displays";

const display = (id: number, label = `Display ${id}`, more: Partial<PlacedDisplay> = {}): PlacedDisplay => ({
  id,
  label,
  width: 1920,
  height: 1080,
  scale: 1,
  primary: false,
  internal: false,
  ...more,
});
const laptop = display(1, "Laptop", { primary: true, internal: true });
const projector = (id: string, displayId: number | null = null, displayLabel = "", enabled = true) => ({
  id,
  displayId,
  displayLabel,
  enabled,
});
const assign = (input: Partial<AssignInput>) =>
  Object.fromEntries(
    assignDisplays({ projectors: [], displays: [], controlDisplayId: 1, ...input }).map((placement) => [
      placement.projectorId,
      placement.displayId,
    ]),
  );

describe("assignDisplays", () => {
  test("one display: the output has to share it with the controls", () => {
    expect(assign({ projectors: [projector("a")], displays: [laptop] })).toEqual({ a: 1 });
  });

  test("two displays: the output takes the external one", () => {
    expect(assign({ projectors: [projector("a")], displays: [laptop, display(2)] })).toEqual({ a: 2 });
  });

  test("the control display is not used while another is free, even when chosen", () => {
    expect(assign({ projectors: [projector("a", 1, "Laptop")], displays: [laptop, display(2)] })).toEqual({ a: 2 });
  });

  test("three projectors go to the displays they chose", () => {
    expect(
      assign({
        projectors: [projector("a", 4), projector("b", 2), projector("c", 3)],
        displays: [laptop, display(2), display(3), display(4)],
      }),
    ).toEqual({ a: 4, b: 2, c: 3 });
  });

  test("an unset projector does not take a display that a later one chose", () => {
    expect(
      assign({ projectors: [projector("a"), projector("b", 2)], displays: [laptop, display(2), display(3)] }),
    ).toEqual({ a: 3, b: 2 });
  });

  test("two projectors that chose the same display are split", () => {
    expect(
      assign({ projectors: [projector("a", 2), projector("b", 2)], displays: [laptop, display(2), display(3)] }),
    ).toEqual({ a: 2, b: 3 });
  });

  test("a changed id is found again by name", () => {
    expect(
      assign({
        projectors: [projector("a", 77, "Epson")],
        displays: [laptop, display(2, "Barco"), display(3, "Epson")],
      }),
    ).toEqual({ a: 3 });
  });

  test("ids that swapped after a restart follow the names", () => {
    expect(
      assign({
        projectors: [projector("a", 2, "Epson"), projector("b", 3, "Barco")],
        displays: [laptop, display(2, "Barco"), display(3, "Epson")],
      }),
    ).toEqual({ a: 3, b: 2 });
  });

  test("size settles two displays with the same name", () => {
    const large = display(3, "Epson", { width: 3840, height: 2160 });
    expect(
      assign({
        projectors: [projector("a", 77, "Epson")],
        displays: [laptop, display(2, "Epson"), large],
        lastUsed: new Map([["a", { ...large, id: 77 }]]),
      }),
    ).toEqual({ a: 3 });
  });

  test("two identical displays with new ids get one projector each", () => {
    const result = assign({
      projectors: [projector("a", 77, "Epson"), projector("b", 78, "Epson")],
      displays: [laptop, display(2, "Epson"), display(3, "Epson")],
    });
    expect(Object.values(result).sort()).toEqual([2, 3]);
  });

  test("identical displays with new ids go by the place each projector had, or from left to right", () => {
    const displays = [laptop, display(12, "Epson", { x: 3840 }), display(11, "Epson", { x: 1920 })];
    const projectors = [projector("a", 5, "Epson"), projector("b", 6, "Epson")];
    expect(assign({ projectors, displays })).toEqual({ a: 11, b: 12 });
    const lastUsed = new Map([
      ["a", display(5, "Epson", { x: 3840 })],
      ["b", display(6, "Epson", { x: 1920 })],
    ]);
    expect(assign({ projectors, displays, lastUsed })).toEqual({ a: 12, b: 11 });
  });

  test("running outputs do not move", () => {
    expect(
      assign({
        projectors: [projector("a"), projector("b", 3)],
        displays: [laptop, display(2), display(3)],
        pinned: new Map([["a", 3]]),
      }),
    ).toEqual({ a: 3, b: 2 });
  });

  test("disabled projectors get nothing, and no displays means no outputs", () => {
    expect(assign({ projectors: [projector("a", 2, "", false)], displays: [laptop, display(2)] })).toEqual({});
    expect(assign({ projectors: [projector("a")], displays: [] })).toEqual({});
  });

  test("the rules hold for thousands of made-up layouts", () => {
    let seed = 46;
    const random = (below: number) => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return Math.floor((seed / 2 ** 32) * below);
    };
    for (let round = 0; round < 5000; round++) {
      const displays = Array.from({ length: 1 + random(5) }, (_, index) =>
        display(10 + index, `Name ${random(3)}`, {
          primary: index === 0,
          internal: random(4) === 0,
          width: random(2) ? 1920 : 3840,
        }),
      );
      const projectors = Array.from({ length: 1 + random(3) }, (_, index) =>
        projector(`p${index}`, random(2) ? 10 + random(7) : null, random(2) ? `Name ${random(4)}` : "", random(5) > 0),
      );
      const controlDisplayId = displays[random(displays.length)]!.id;
      const placements = assignDisplays({ projectors, displays, controlDisplayId });
      const used = placements.map((placement) => placement.displayId);
      const enabled = projectors.filter((entry) => entry.enabled).map((entry) => entry.id);

      expect(placements.map((placement) => placement.projectorId)).toEqual(enabled);
      expect(used.every((id) => displays.some((entry) => entry.id === id))).toBe(true);
      // Nothing is shared while a display is free.
      expect(new Set(used).size).toBe(Math.min(enabled.length, displays.length));
      // The control display is used only when every other one is.
      if (used.includes(controlDisplayId)) expect(new Set(used).size).toBe(displays.length);
    }
  });
});

describe("findReturned", () => {
  const lost = display(5, "Epson");
  const find = (missing: PlacedDisplay, displays: PlacedDisplay[], inUse = new Set<number>()) =>
    findReturned([{ projectorId: "a", display: missing }], displays, inUse).get("a")?.id;

  test("finds the same display, by id or by name and size", () => {
    expect(find(lost, [laptop, lost])).toBe(5);
    expect(find(lost, [laptop, display(9, "Epson")])).toBe(9);
  });

  test("waits instead of taking a different display", () => {
    expect(find(lost, [laptop, display(9, "Barco")])).toBeUndefined();
    expect(find(lost, [display(9, "Epson", { width: 1280 })])).toBeUndefined();
    expect(find(lost, [display(5, "Barco")])).toBeUndefined();
    expect(find(lost, [display(9, "Epson")], new Set([9]))).toBeUndefined();
  });

  test("identical projectors keep their sides, whatever order they come back in", () => {
    const missing = [
      { projectorId: "left", display: display(5, "Epson", { x: 1920 }) },
      { projectorId: "right", display: display(6, "Epson", { x: 3840 }) },
    ];
    const left = display(11, "Epson", { x: 1920 });
    const right = display(12, "Epson", { x: 3840 });
    for (const displays of [[right, left], [left, right]]) {
      const found = findReturned(missing, displays, new Set());
      expect([found.get("left")?.id, found.get("right")?.id]).toEqual([11, 12]);
    }
    // Only one is back, in the right-hand place.
    expect([...findReturned(missing, [right], new Set()).keys()]).toEqual(["right"]);
    // Both moved 100 pixels along. Their order still decides.
    const moved = findReturned(missing, [display(12, "Epson", { x: 3940 }), display(11, "Epson", { x: 2020 })], new Set());
    expect([moved.get("left")?.id, moved.get("right")?.id]).toEqual([11, 12]);
  });
});
