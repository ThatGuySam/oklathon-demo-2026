import { describe, expect, test } from "bun:test";
import type { Corners, Joint, TrackingSetup } from "../shared/types";
import { autoWallCorners, type Picture } from "./corners";
import { OneEuro } from "./filter";
import { measureBody, standsOnGround, wallMapping } from "./geometry";
import { PeopleTracker } from "./people";
import { searchRegions } from "./place";
import { buildFigure } from "./pose";

const ASPECT = 16 / 9;
/** The front wall in the show's night render, 1920 by 1080. */
const WALL: Corners = [[0.065, 0.195], [0.94, 0.18], [0.94, 0.62], [0.065, 0.617]];

const setup = (changes: Partial<TrackingSetup> = {}): TrackingSetup => ({
  enabled: true, cameraLabel: "", mode: "elsewhere", wallCorners: WALL, mirror: false,
  character: "star", characterScale: 1, maxPeople: 1, ...changes,
});

/** A standing body. Offsets are fractions of its height: across, then up from the floor. */
function standing(x: number, floor: number, height: number): Joint[] {
  const joints: Joint[] = Array.from({ length: 33 }, () => ({ x, y: floor - 0.9 * height, z: 0, score: 0.95 }));
  const put = (i: number, across: number, up: number) => {
    joints[i] = { x: x + (across * height) / ASPECT, y: floor - up * height, z: 0, score: 0.95 };
  };
  for (const [side, first] of [[1, 0], [-1, 1]] as const) {
    put(11 + first, side * 0.12, 0.82); put(13 + first, side * 0.2, 0.65); put(15 + first, side * 0.22, 0.48);
    for (const i of [17, 19, 21]) put(i + first, side * 0.22, 0.45);
    put(23 + first, side * 0.07, 0.51); put(25 + first, side * 0.08, 0.27); put(27 + first, side * 0.08, 0.04);
    put(29 + first, side * 0.08, 0.01); put(31 + first, side * 0.1, 0);
  }
  return joints;
}

describe("wall mapping", () => {
  test("sends each camera corner to the matching picture corner and back", () => {
    const mapping = wallMapping(WALL)!;
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([x, y], i) => {
      const image = { x: WALL[i]![0], y: WALL[i]![1] };
      const wall = mapping.toWall(image);
      expect(wall.x).toBeCloseTo(x!, 6);
      expect(wall.y).toBeCloseTo(y!, 6);
      expect(mapping.toImage(wall).x).toBeCloseTo(image.x, 6);
    });
  });
  test("refuses crossed corners", () => {
    expect(wallMapping([[0, 0], [1, 1], [1, 0], [0, 1]])).toBeNull();
  });
});

describe("One Euro filter", () => {
  test("calms jitter and still follows a fast move", () => {
    const filter = new OneEuro();
    let low = 1, high = 0;
    for (let i = 0; i < 90; i++) {
      const value = filter.next(0.5 + (i % 2 ? 0.005 : -0.005), i * 33);
      if (i > 30) { low = Math.min(low, value); high = Math.max(high, value); }
    }
    expect(high - low).toBeLessThan(0.005);
    let value = 0;
    for (let i = 90; i < 100; i++) value = filter.next(0.9, i * 33);
    expect(value).toBeGreaterThan(0.85);
  });
});

describe("first person lock", () => {
  test("keeps the first person when another walks past them", () => {
    const people = new PeopleTracker();
    let id: number | undefined;
    for (let i = 0; i < 90; i++) {
      const poses = [standing(0.5, 0.9, 0.5)];
      if (i > 10) poses.push(standing(0.1 + (i - 10) * 0.011, 0.95, 0.58));
      const seen = people.step(poses, i * 33, setup(), ASPECT);
      if (i === 5) id = seen[0]?.id;
      if (i >= 5) {
        expect(seen.map((person) => person.id)).toEqual([id!]);
        expect(seen[0]!.joints[23]!.x).toBeCloseTo(0.52, 1);
      }
    }
  });

  test("keeps the first person when they are hidden for a moment by a passer-by", () => {
    const people = new PeopleTracker();
    let id: number | undefined;
    for (let i = 0; i < 90; i++) {
      const walker = 0.1 + i * 0.011;
      const hidden = Math.abs(walker - 0.5) < 0.05;
      const poses = [standing(walker, 0.95, 0.58)];
      // The first person enters before the walker can be confirmed.
      if (i < 3) poses.pop();
      if (!hidden) poses.push(standing(0.5, 0.9, 0.5));
      const seen = people.step(poses, i * 33, setup(), ASPECT);
      if (i === 5) id = seen[0]?.id;
      if (i === 89) {
        expect(seen[0]!.id).toBe(id!);
        expect(seen[0]!.joints[23]!.x).toBeCloseTo(0.52, 1);
      }
    }
  });

  test("frees the slot after about 1.5 seconds, then the next person takes it", () => {
    const people = new PeopleTracker();
    const other = standing(0.8, 0.9, 0.5);
    for (let t = 0; t <= 300; t += 33) people.step([standing(0.2, 0.9, 0.5)], t, setup(), ASPECT);
    const first = people.step([standing(0.2, 0.9, 0.5), other], 330, setup(), ASPECT)[0]!.id;
    let changed = 0;
    for (let t = 363; t < 3000 && !changed; t += 33) {
      if (people.step([other], t, setup(), ASPECT)[0]?.id !== first) changed = t;
    }
    expect(changed).toBeGreaterThan(1800);
    expect(changed).toBeLessThan(1900);
  });

  test("gives two people two steady ids", () => {
    const people = new PeopleTracker();
    const ids = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const pair = [standing(0.2 + i * 0.002, 0.9, 0.5), standing(0.8, 0.9, 0.5)];
      const seen = people.step(i % 2 ? pair : pair.reverse(), i * 33, setup({ maxPeople: 2 }), ASPECT);
      if (i > 5) ids.add(seen.map((person) => person.id).join());
    }
    expect(ids.size).toBe(1);
  });
});

describe("placing people", () => {
  const place = (x: number, floor: number, height: number, changes: Partial<TrackingSetup>) => {
    const people = new PeopleTracker();
    let wall: Joint[] = [];
    for (let i = 0; i < 6; i++) wall = people.step([standing(x, floor, height)], i * 33, setup(changes), ASPECT)[0]?.wall ?? [];
    return wall;
  };
  const middle = (wall: Joint[]) => (wall[23]!.x + wall[24]!.x) / 2;

  test("wall mode puts the cartoon behind the person, above the picture's edge", () => {
    const wall = place(0.065 + 0.875 / 2, 0.7, 0.15, { mode: "wall" });
    expect(middle(wall)).toBeCloseTo(0.5, 1);
    expect(Math.max(...wall.map((joint) => joint.y))).toBeLessThan(0.95);
  });
  test("mirror swaps sides elsewhere", () => {
    expect(middle(place(0.3, 0.9, 0.5, {}))).toBeCloseTo(0.25, 2);
    expect(middle(place(0.3, 0.9, 0.5, { mirror: true }))).toBeCloseTo(0.75, 2);
  });
  test("the whole body stays inside the picture at the edges", () => {
    for (const x of [0.02, 0.98]) for (const joint of place(x, 0.9, 0.5, { characterScale: 3 })) {
      expect(joint.x).toBeGreaterThanOrEqual(0.01);
      expect(joint.x).toBeLessThanOrEqual(0.99);
      expect(joint.y).toBeGreaterThanOrEqual(0.01);
    }
  });
});

describe("guard against the projected picture", () => {
  const onGround = (x: number, floor: number, height: number) =>
    standsOnGround(measureBody(standing(x, floor, height), ASPECT)!, WALL);
  test("accepts feet on the ground, rejects bodies inside the picture", () => {
    expect(onGround(0.5, 0.7, 0.15)).toBe(true);
    expect(onGround(0.5, 0.58, 0.2)).toBe(false);
    expect(onGround(0.55, 0.619, 0.42)).toBe(false);
  });
  test("a cartoon alone never becomes a person", () => {
    const people = new PeopleTracker();
    for (let i = 0; i < 60; i++) {
      expect(people.step([standing(0.5, 0.58, 0.2)], i * 33, setup({ mode: "wall" }), ASPECT)).toEqual([]);
    }
  });
  test("a cartoon cannot keep the slot after the person leaves", () => {
    const people = new PeopleTracker();
    for (let i = 0; i < 10; i++) people.step([standing(0.5, 0.65, 0.2)], i * 33, setup({ mode: "wall" }), ASPECT);
    let last = people.step([], 400, setup({ mode: "wall" }), ASPECT);
    expect(last.length).toBe(1);
    for (let t = 433; t < 4000; t += 33) last = people.step([standing(0.5, 0.59, 0.2)], t, setup({ mode: "wall" }), ASPECT);
    expect(last).toEqual([]);
  });
  test("search crops stay inside the image", () => {
    for (const r of searchRegions(setup({ mode: "wall" }), ASPECT)) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(1.000001);
      expect(r.y + r.height).toBeLessThanOrEqual(1.000001);
    }
  });
});

describe("finding the wall corners", () => {
  const width = 640, height = 360;
  const picture = (value: (x: number, y: number) => number): Picture => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const noise = ((x * 7919 + y * 104729) % 7) - 3;
      data.fill(value(x / width, y / height) + noise, (y * width + x) * 4, (y * width + x) * 4 + 4);
    }
    return { data, width, height };
  };
  const mapping = wallMapping(WALL)!;
  const wallLight = (x: number, y: number) => {
    const p = mapping.toWall({ x, y });
    if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return y > 0.63 ? 34 : 20;
    const window = p.x * 24 % 4 < 1 && p.y > 0.65;
    return window ? 24 : 120;
  };
  test("finds them with dark windows, noise and a faint ground reflection", () => {
    const found = autoWallCorners(picture(() => 20), picture(wallLight))!;
    expect(found).not.toBeNull();
    found.forEach(([x, y], i) => {
      expect(Math.abs(x - WALL[i]![0])).toBeLessThan(0.01);
      expect(Math.abs(y - WALL[i]![1])).toBeLessThan(0.015);
    });
  });
  test("returns null when nothing changed, or the wall runs out of view", () => {
    expect(autoWallCorners(picture(() => 20), picture(() => 21))).toBeNull();
    expect(autoWallCorners(picture(() => 20), picture((_, y) => (y > 0.3 ? 120 : 20)))).toBeNull();
  });
});

describe("cartoon body", () => {
  const size = { width: 3360, height: 960 };
  test("missing or wild joints stay near the body", () => {
    const joints = standing(0.5, 0.9, 0.42);
    for (const i of [13, 14, 15, 16, 25, 26, 27, 28]) joints[i] = { x: 0, y: 0, z: 0, score: i % 2 ? 0.05 : 0.9 };
    const figure = buildFigure(joints, size, 400)!;
    for (const limb of [figure.leftArm, figure.rightArm, figure.leftLeg, figure.rightLeg]) {
      for (const p of [limb.middle, limb.end]) {
        expect(Math.hypot(p.x - figure.hips.x, p.y - figure.hips.y)).toBeLessThan(400);
      }
    }
  });
  test("draws nothing without a torso", () => {
    expect(buildFigure(standing(0.5, 0.9, 0.42).map((joint) => ({ ...joint, score: 0 })), size, 400)).toBeNull();
  });
});
