import { describe, expect, test } from "bun:test";
import type { Corners, Joint, TrackingSetup } from "../shared/types";
import { autoWallCorners, type Picture } from "./corners";
import { blockReports, REPORT_URL } from "./engine";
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

  test("does not swap when someone walks past a person who stands still, and the model sees only one of them", () => {
    for (const every of [33, 100]) {
      const people = new PeopleTracker();
      let id: number | undefined, x = 0;
      for (let t = 0; t < 9000; t += every) {
        x = 0.15 + (t / 9000) * 0.6;
        const poses = [standing(x, 0.68, 0.1)];
        // Closer than a third of a body, the two look like one, and it is the wrong one.
        if (Math.abs(x - 0.5) * ASPECT < 0.03) poses.pop();
        if (t > 1000) poses.push(standing(0.5, 0.67, 0.1));
        const seen = people.step(poses, t, setup({ mode: "wall" }), ASPECT);
        if (t < 1000) id = seen[0]?.id ?? id;
        else expect(seen.map((person) => person.id)).toEqual([id!]);
      }
      const last = people.step([standing(x, 0.68, 0.1), standing(0.5, 0.67, 0.1)], 9000, setup({ mode: "wall" }), ASPECT);
      expect(last[0]!.joints[23]!.x).toBeCloseTo(0.75, 1);
    }
  });

  test("does not follow someone nearer the camera who passes in front", () => {
    const people = new PeopleTracker();
    let id: number | undefined;
    for (let t = 0; t < 8000; t += 66) {
      const x = 0.15 + t * 0.00005, other = 0.9 - t * 0.0001;
      const poses = [standing(other, 0.74, 0.115)];
      if (Math.abs(x - other) * ASPECT > 0.05) poses.push(standing(x, 0.68, 0.1));
      const seen = people.step(t < 1500 ? poses.slice(1) : poses, t, setup({ mode: "wall" }), ASPECT);
      if (t < 1500) { id = seen[0]?.id ?? id; continue; }
      expect(seen.map((person) => person.id)).toEqual([id!]);
      expect(Math.abs(seen[0]!.joints[23]!.x - x)).toBeLessThan(0.06);
    }
  });

  test("a missed detection does not move the cartoon to someone smaller further away", () => {
    const people = new PeopleTracker();
    const near = standing(0.36, 0.95, 0.35), far = standing(0.43, 0.85, 0.25);
    for (let t = 0; t < 500; t += 66) people.step([near], t, setup(), ASPECT);
    for (let t = 528; t < 1400; t += 66) {
      expect(people.step([far], t, setup(), ASPECT)[0]!.joints[23]!.x).toBeLessThan(0.4);
    }
  });
  test("one bad height reading does not lose a person who keeps walking", () => {
    const people = new PeopleTracker();
    let id: number | undefined;
    for (let i = 0; i < 90; i++) {
      const bad = i === 30 || i === 31;
      const seen = people.step([standing(0.3 + i * 0.003, 0.68, bad ? 0.165 : 0.1)], i * 50, setup({ mode: "wall" }), ASPECT);
      if (i === 20) id = seen[0]?.id;
      if (i > 20) expect(seen[0]?.id).toBe(id!);
    }
  });
  test("nobody takes the place of a person who is outside the crop we looked at", () => {
    const people = new PeopleTracker();
    const near = standing(0.33, 0.95, 0.35), far = standing(0.43, 0.85, 0.25), wall = setup({ mode: "wall", maxPeople: 2 });
    for (let t = 0; t < 500; t += 50) people.step([near], t, wall, ASPECT);
    const id = people.step([near], 500, wall, ASPECT)[0]!.id;
    const crop = { x: 0.36, y: 0.4, width: 0.2, height: 0.5 };
    for (let t = 550; t < 1300; t += 50) people.step([far], t, wall, ASPECT, crop);
    const seen = people.step([near, far], 1300, wall, ASPECT);
    expect(seen).toHaveLength(2);
    expect(seen[0]!.id).toBe(id);
    expect(seen[0]!.joints[23]!.x).toBeLessThan(0.38);
  });

  test("waits longer for someone hidden behind another person", () => {
    const people = new PeopleTracker();
    for (let t = 0; t < 500; t += 50) people.step([standing(0.5, 0.8, 0.3)], t, setup(), ASPECT);
    const first = people.step([standing(0.5, 0.8, 0.3)], 500, setup(), ASPECT)[0]!.id;
    for (let t = 550; t < 3000; t += 50) people.step([standing(0.505, 0.98, 0.6)], t, setup(), ASPECT);
    expect(people.step([standing(0.5, 0.8, 0.3), standing(0.6, 0.98, 0.6)], 3000, setup(), ASPECT)[0]!.id).toBe(first);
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
  test("the cartoon never sinks out of the picture when the feet are hidden", () => {
    const people = new PeopleTracker();
    let wall: Joint[] = [];
    for (let i = 0; i < 20; i++) {
      const body = standing(0.5, 0.9 + i * 0.03, 0.5).map((joint, j) => (j > 24 ? { ...joint, score: 0.1 } : joint));
      wall = people.step([body], i * 33, setup(), ASPECT)[0]?.wall ?? wall;
    }
    expect(wall[23]!.y).toBeLessThan(0.86);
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
  test("rejects a tall body with its feet just below the picture, such as a reflection", () => {
    expect(onGround(0.5, 0.68, 0.45)).toBe(false);
    expect(onGround(0.5, 0.85, 0.3)).toBe(true);
  });
  test("a few false sightings in a row do not make a person", () => {
    const people = new PeopleTracker();
    for (let i = 0; i < 100; i++) {
      const seen = people.step(i % 8 < 4 ? [standing(0.5, 0.7, 0.12)] : [], i * 40, setup({ mode: "wall" }), ASPECT);
      expect(seen).toEqual([]);
    }
  });
  test("a cartoon alone never becomes a person", () => {
    const people = new PeopleTracker();
    for (let i = 0; i < 60; i++) {
      expect(people.step([standing(0.5, 0.58, 0.2)], i * 33, setup({ mode: "wall" }), ASPECT)).toEqual([]);
    }
  });
  test("a cartoon cannot keep the slot after the person leaves", () => {
    const people = new PeopleTracker();
    for (let i = 0; i < 10; i++) people.step([standing(0.5, 0.7, 0.2)], i * 33, setup({ mode: "wall" }), ASPECT);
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
  test("raised hands stay beside the big cartoon head", () => {
    const joints = standing(0.5, 0.9, 0.42);
    for (const i of [13, 14, 15, 16]) joints[i] = { ...joints[0]!, y: i < 15 ? 0.5 : 0.45, score: 0.9 };
    const { head, leftArm, rightArm } = buildFigure(joints, size, 400)!;
    for (const arm of [leftArm, rightArm]) expect(Math.hypot(arm.end.x - head.x, arm.end.y - head.y)).toBeGreaterThan(90);
    expect(leftArm.end.x).toBeGreaterThan(rightArm.end.x);
  });
  test("a body seen from one side only stands upright", () => {
    const joints = standing(0.5, 0.9, 0.42).map((joint, i) =>
      // The picture is wider than a camera frame, so narrow the body to keep its shape.
      (i > 10 && i % 2 === 0 ? { x: 0, y: 0, z: 0, score: 0 } : { ...joint, x: 0.5 + (joint.x - 0.5) * (ASPECT / 3.5) }));
    const { neck, hips } = buildFigure(joints, size, 400)!;
    expect(Math.abs(neck.x - hips.x)).toBeLessThan(12);
  });
  test("draws nothing without a torso", () => {
    expect(buildFigure(standing(0.5, 0.9, 0.42).map((joint) => ({ ...joint, score: 0 })), size, 400)).toBeNull();
  });
});

describe("nothing leaves the computer", () => {
  test("MediaPipe's usage reports are answered locally, other requests pass", async () => {
    const asked: string[] = [];
    const scope = { fetch: Object.assign(async (input: unknown) => { asked.push(String(input)); return new Response("real"); }, { preconnect() {} }) as unknown as typeof fetch };
    blockReports(scope);
    expect((await scope.fetch(`${REPORT_URL}v1/log`, { method: "POST" })).ok).toBe(true);
    expect(await (await scope.fetch("./tracking/pose_landmarker.task")).text()).toBe("real");
    expect(asked).toEqual(["./tracking/pose_landmarker.task"]);
  });
  test("the installed MediaPipe sends to no other address", async () => {
    const code = await Bun.file(Bun.resolveSync("@mediapipe/tasks-vision", import.meta.dir)).text();
    const sent = [...code.matchAll(/url:\s*"(https?:[^"]+)"/g)].map((match) => match[1]);
    expect(sent).toEqual([`${REPORT_URL}v1/log`]);
  });
});
