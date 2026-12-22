import { expect, test } from "bun:test";
import type { Person } from "../shared/types";
import { seeded } from "../scene/building";
import { ASPECT, Play } from "./play";

function person(x: number, hands: number, feet = 0.93): Person {
  const wall = Array.from({ length: 33 }, () => ({ x, y: 0.7, z: 0, score: 1 }));
  for (const i of [15, 16]) wall[i] = { x: hands, y: 0.6, z: 0, score: 1 };
  for (const i of [27, 28]) wall[i] = { x, y: feet, z: 0, score: 1 };
  return { id: 1, joints: wall, wall, seenMs: 0 };
}

test("a fast hand moves nearby fish in the same update", () => {
  const play = new Play(seeded(1));
  const fish = play.state.fish[0]!;
  Object.assign(fish, { x: 0.5 * ASPECT + 0.1, y: 0.6, vx: 0, vy: 0 });
  play.setPeople([person(0.5, 0.4)], 1000);
  expect(fish.vx).toBe(0);
  play.setPeople([person(0.5, 0.5)], 1033);
  expect(fish.vx).toBeGreaterThan(0.3);
});

test("hands make bubbles, more when they move, and within a tenth of a second", () => {
  const count = (move: number) => {
    const play = new Play(seeded(2));
    play.setPeople([person(0.5, 0.4)], 0);
    play.setPeople([person(0.5, 0.4 + move)], 33);
    for (let i = 0; i < 6; i++) play.step(1 / 60);
    return play.state.bubbles.length;
  };
  expect(count(0.05)).toBeGreaterThan(count(0));
  expect(count(0.05)).toBeGreaterThanOrEqual(3);
});

test("arriving and landing a jump both make a ripple, standing still does not", () => {
  const play = new Play(seeded(3));
  play.setPeople([person(0.5, 0.5)], 0);
  expect(play.state.ripples).toHaveLength(1);
  play.step(0.05);
  play.setPeople([person(0.5, 0.5)], 33);
  expect(play.state.ripples).toHaveLength(1);
  play.setPeople([person(0.5, 0.5, 0.8)], 66);
  play.setPeople([person(0.5, 0.5, 0.93)], 100);
  play.setPeople([person(0.5, 0.5, 0.93)], 133);
  expect(play.state.ripples.length).toBeGreaterThan(1);
});

test("fish stay in the picture for ten minutes", () => {
  const play = new Play(seeded(4));
  play.setPeople([person(0.3, 0.35)], 0);
  for (let i = 0; i < 36_000; i++) play.step(1 / 60);
  for (const fish of play.state.fish) {
    expect(fish.y).toBeGreaterThanOrEqual(0.12);
    expect(fish.y).toBeLessThanOrEqual(0.92);
    expect(Number.isFinite(fish.x)).toBe(true);
    expect(fish.x).toBeLessThanOrEqual(ASPECT + 0.4);
  }
  expect(play.state.bubbles.length).toBeLessThanOrEqual(220);
});
