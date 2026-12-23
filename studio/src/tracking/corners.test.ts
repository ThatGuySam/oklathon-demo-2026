import { describe, expect, test } from "bun:test";
import type { Corners } from "../shared/types";
import { autoWallCorners, type Picture } from "./corners";
import { wallMapping } from "./geometry";

const WIDTH = 1280, HEIGHT = 720;
const WALL_M = { width: 29.26, height: 29.26 / 3.5 };

/** Repeatable random numbers (mulberry32), so a failure can be run again. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface View { across: number; back: number; up: number; turn: number; roll: number; fov: number }

/** Where a real camera at this place sees the wall's corners. `turn` and `roll` are degrees away from a level aim at the wall's middle. */
function cornersFrom(view: View): Corners {
  const rad = Math.PI / 180;
  const eye = [view.across, view.up, view.back] as const;
  const aim = [WALL_M.width / 2 - eye[0], WALL_M.height * 0.35 - eye[1], -eye[2]] as const;
  const yaw = Math.atan2(aim[0], -aim[2]) + view.turn * rad;
  const pitch = Math.atan2(aim[1], Math.hypot(aim[0], aim[2]));
  const focal = 0.5 / Math.tan((view.fov * rad) / 2);
  const see = (X: number, Y: number): [number, number] => {
    const dx = X - eye[0], dy = Y - eye[1], dz = -eye[2];
    const right = dx * Math.cos(yaw) + dz * Math.sin(yaw);
    const level = dx * Math.sin(yaw) - dz * Math.cos(yaw);
    const depth = level * Math.cos(pitch) + dy * Math.sin(pitch);
    const up = dy * Math.cos(pitch) - level * Math.sin(pitch);
    const x = (focal * right) / depth, y = (-focal * up) / depth;
    const r = view.roll * rad;
    return [0.5 + x * Math.cos(r) - y * Math.sin(r), 0.5 + ((x * Math.sin(r) + y * Math.cos(r)) * WIDTH) / HEIGHT];
  };
  return [see(0, WALL_M.height), see(WALL_M.width, WALL_M.height), see(WALL_M.width, 0), see(0, 0)];
}

interface Light { ambient: number; white: number; noise: number; wet: number; falloff: number; walker: boolean }

/** A noisy camera frame of the building. The wall has dark windows, uneven light, soft edges and a wet ground below it. */
function shoot(corners: Corners, lit: boolean, light: Light, next: () => number): Picture {
  const mapping = wallMapping(corners)!;
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  const soft = 0.002;
  const edge = (value: number) => Math.min(1, Math.max(0, value / soft + 0.5));
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const image = { x: (x + 0.5) / WIDTH, y: (y + 0.5) / HEIGHT };
      const p = mapping.toWall(image);
      const inside = edge(p.x) * edge(1 - p.x) * edge(3.5 * p.y) * edge(3.5 * (1 - p.y));
      const across = (p.x * 9) % 1;
      const window = across > 0.35 && across < 0.65 && ((p.y > 0.2 && p.y < 0.5) || (p.y > 0.65 && p.y < 0.95));
      const surface = window ? 0.12 : 0.85 + 0.15 * Math.cos(p.x * 260);
      const even = 1 - light.falloff * ((p.x - 0.5) ** 2 + (p.y - 0.5) ** 2) * 2;
      const beam = lit ? light.white : light.white * 0.01;
      let value = light.ambient + inside * surface * (light.ambient * 0.8 + beam * even);
      const mirrored = p.y - 1;
      if (mirrored > 0.01 && mirrored < 1 && p.x > 0 && p.x < 1) value += light.wet * beam * even * (1 - mirrored);
      // Someone walks past in front of the wall between the two pictures.
      const walker = light.walker ? (lit ? 0.62 : 0.3) : -1;
      if (Math.abs(p.x - walker) < 0.012 && p.y > 0.8 && p.y < 1.08) value = light.ambient * 0.5;
      // Box and Muller: a normal spread, like real sensor noise.
      const noise = light.noise * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
      data.fill(value + noise, (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3);
      data[(y * WIDTH + x) * 4 + 3] = 255;
    }
  }
  return { data, width: WIDTH, height: HEIGHT };
}

const farthest = (found: Corners, truth: Corners) =>
  Math.max(...found.map(([x, y], i) => Math.hypot((x - truth[i]![0]) * WIDTH, (y - truth[i]![1]) * HEIGHT)));

describe("finding the wall from an angle", () => {
  const cases: [string, View, Partial<Light>][] = [
    ["straight on", { across: 14.6, back: 27, up: 1.6, turn: 0, roll: 0, fov: 68 }, {}],
    ["from the left", { across: -2, back: 25, up: 1.6, turn: -3, roll: 1, fov: 68 }, {}],
    ["from the far right", { across: 36, back: 20, up: 1.6, turn: 6, roll: -2, fov: 75 }, {}],
    ["from a high tripod, tilted", { across: 8, back: 24, up: 4, turn: 0, roll: 5, fov: 74 }, {}],
    ["dim projector", { across: 6, back: 26, up: 1.6, turn: 0, roll: 1, fov: 70 }, { white: 45 }],
    ["strong noise", { across: 22, back: 26, up: 1.6, turn: 0, roll: -1, fov: 70 }, { noise: 14 }],
    ["wet ground", { across: 10, back: 26, up: 1.6, turn: 0, roll: 0, fov: 70 }, { wet: 0.3 }],
    ["uneven light", { across: 18, back: 26, up: 1.6, turn: 0, roll: 0, fov: 70 }, { falloff: 0.8 }],
    ["someone walking past", { across: 14, back: 27, up: 1.6, turn: 0, roll: 0, fov: 68 }, { walker: true }],
  ];
  const light: Light = { ambient: 18, white: 150, noise: 5, wet: 0.08, falloff: 0.35, walker: false };
  for (const [name, view, changes] of cases) {
    test(name, () => {
      const next = random(46);
      const truth = cornersFrom(view), now = { ...light, ...changes };
      const found = autoWallCorners(shoot(truth, false, now, next), shoot(truth, true, now, next));
      expect(found).not.toBeNull();
      // 10 pixels in a 1280 wide picture is about 25 cm on the wall.
      expect(farthest(found!, truth)).toBeLessThan(10);
    });
  }

  test("random views are either right or refused", () => {
    const next = random(2027);
    const errors: number[] = [];
    let refused = 0;
    for (let i = 0; i < 24; i++) {
      const view = { across: -4 + 37 * next(), back: 22 + 8 * next(), up: 1.4 + 3 * next(), turn: -4 + 8 * next(), roll: -5 + 10 * next(), fov: 74 };
      const truth = cornersFrom(view);
      const now = { ambient: 6 + 40 * next(), white: 50 + 150 * next(), noise: 2 + 10 * next(), wet: 0.3 * next(), falloff: 0.7 * next(), walker: next() > 0.5 };
      const found = autoWallCorners(shoot(truth, false, now, next), shoot(truth, true, now, next));
      if (found) errors.push(farthest(found, truth)); else refused++;
    }
    errors.sort((a, b) => a - b);
    console.log(`Corner error in pixels of 1280: median ${errors[Math.floor(errors.length / 2)]?.toFixed(1)}, worst ${errors.at(-1)?.toFixed(1)}. Refused ${refused} of 24.`);
    expect(errors.at(-1)).toBeLessThan(12);
    expect(refused).toBeLessThan(6);
  }, 60_000);
});
