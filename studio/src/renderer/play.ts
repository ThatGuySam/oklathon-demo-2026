// What the kids can move: fish, bubbles and light ripples. Runs in the control window only. Outputs draw the snapshots it
// sends, so neighbouring projectors always show the same fish in the same place.
import type { Joint, Person } from "../shared/types";

/** Positions are in picture heights: x runs 0 to 3.5, y runs 0 at the top to 1 at the ground. */
export interface Fish { x: number; y: number; vx: number; vy: number; size: number; look: number; phase: number }
export interface Bubble { x: number; y: number; r: number; age: number }
export interface Ripple { x: number; y: number; age: number; strength: number; /** Height over width. Rings on the ground lie flat, and rings around a hand are round. */ flat: number }
export interface PlayState { fish: Fish[]; bubbles: Bubble[]; ripples: Ripple[]; time: number }

export const ASPECT = 3.5;
const FISH = 28;
const WRISTS = [15, 16] as const, ANKLES = [27, 28] as const, HIPS = [23, 24] as const;
const SURE = 0.3;
const RIPPLE_LIFE = 1.6;

interface Mark { x: number; y: number; vx: number; vy: number }
interface Trail { marks: Map<number, Mark>; stepped: Map<number, number>; due: number }

export class Play {
  readonly state: PlayState = { fish: [], bubbles: [], ripples: [], time: 0 };
  private trails = new Map<number, Trail>();
  private people: Person[] = [];
  private seenAt = 0;

  constructor(private readonly random: () => number = Math.random) {
    for (let i = 0; i < FISH; i++) {
      this.state.fish.push({
        x: random() * ASPECT, y: 0.35 + random() * 0.45, vx: random() < 0.5 ? -0.1 : 0.1, vy: 0,
        size: 0.046 + random() * 0.036, look: i % 4, phase: random() * 6.28,
      });
    }
  }

  /** Reacts at once, so a movement shows in the very next picture. */
  setPeople(people: Person[], timeMs: number): void {
    const dt = Math.min(0.25, Math.max(0.008, (timeMs - this.seenAt) / 1000));
    this.seenAt = timeMs;
    this.people = people;
    const here = new Set(people.map((p) => p.id));
    for (const id of this.trails.keys()) if (!here.has(id)) this.trails.delete(id);

    for (const person of people) {
      const known = this.trails.get(person.id);
      const trail: Trail = known ?? { marks: new Map(), stepped: new Map(), due: 0 };
      this.trails.set(person.id, trail);
      for (const index of [...WRISTS, ...ANKLES, ...HIPS]) {
        const joint = person.wall[index];
        if (!sure(joint)) { trail.marks.delete(index); continue; }
        const x = joint.x * ASPECT, y = joint.y;
        const before = trail.marks.get(index);
        const mark: Mark = before ? { x, y, vx: (x - before.x) / dt, vy: (y - before.y) / dt } : { x, y, vx: 0, vy: 0 };
        trail.marks.set(index, mark);
        if (isWrist(index) && Math.hypot(mark.vx, mark.vy) > 0.75) this.splash(trail, index, mark);
        if (isAnkle(index) && before) this.maybeStep(trail, index, before, mark);
      }
      if (!known) {
        const at = middle(trail);
        if (at) this.ripple(at.x, 0.93, 1.5, 0.3);
      }
    }
    this.pushFish();
  }

  step(dt: number): void {
    const { state } = this;
    dt = Math.min(dt, 0.05);
    state.time += dt;
    this.emitBubbles(dt);

    const friends = this.people.flatMap((p) => {
      const trail = this.trails.get(p.id), at = trail && middle(trail);
      return at ? [at] : [];
    });
    for (const fish of state.fish) {
      const near = closest(friends, fish);
      let ax = 0.05 * Math.cos(fish.phase + state.time * 0.4), ay = 0.05 * Math.sin(fish.phase * 1.7 + state.time * 0.9);
      if (near && near.distance < 1.1) {
        // Circle a calm player at arm's length.
        const pull = (near.distance - 0.27) * 1.3;
        ax += (near.dx / near.distance) * pull - (near.dy / near.distance) * 0.28;
        ay += (near.dy / near.distance) * pull + (near.dx / near.distance) * 0.28;
      }
      ay += (clamp(fish.y, 0.3, 0.86) - fish.y) * 4;
      fish.vx += ax * dt;
      fish.vy += ay * dt;
      const speed = Math.hypot(fish.vx, fish.vy), cruise = 0.16;
      const drag = speed > cruise ? Math.exp(-1.5 * dt) : 1;
      fish.vx *= drag;
      fish.vy *= drag;
      if (speed < 0.05) fish.vx += (fish.vx < 0 ? -1 : 1) * 0.1 * dt;
      // Leave one side fully before coming back on the other.
      fish.x = ((fish.x + fish.vx * dt + ASPECT + 0.6) % (ASPECT + 0.4)) - 0.2;
      fish.y = clamp(fish.y + fish.vy * dt, 0.12, 0.92);
    }

    for (const b of state.bubbles) {
      b.age += dt;
      b.y -= (0.14 + b.r * 3) * dt;
      b.x += Math.sin(b.age * 5 + b.r * 900) * 0.03 * dt;
    }
    state.bubbles = state.bubbles.filter((b) => b.y > 0.05 && b.age < 5);
    for (const r of state.ripples) r.age += dt;
    state.ripples = state.ripples.filter((r) => r.age < RIPPLE_LIFE);
  }

  private pushFish(): void {
    for (const trail of this.trails.values()) {
      for (const [index, m] of trail.marks) {
        const speed = Math.hypot(m.vx, m.vy);
        if (speed < 0.55 || HIPS.some((h) => h === index)) continue;
        for (const fish of this.state.fish) {
          const dx = fish.x - m.x, dy = fish.y - m.y, d = Math.hypot(dx, dy);
          if (d > 0.45) continue;
          const kick = Math.min(1.5, 0.5 + speed * 0.5) * (1 - d / 0.45);
          fish.vx = clamp(fish.vx + (dx / (d + 0.02)) * kick, -1.6, 1.6);
          fish.vy = clamp(fish.vy + (dy / (d + 0.02)) * kick, -0.9, 0.9);
        }
      }
    }
  }

  private emitBubbles(dt: number): void {
    for (const trail of this.trails.values()) {
      for (const index of WRISTS) {
        const m = trail.marks.get(index);
        if (!m) continue;
        trail.due += dt * Math.min(45, 3 + Math.hypot(m.vx, m.vy) * 22);
        while (trail.due >= 1) {
          trail.due -= 1;
          if (this.state.bubbles.length < 220) {
            this.state.bubbles.push({
              x: m.x + (this.random() - 0.5) * 0.04, y: m.y + (this.random() - 0.5) * 0.04, r: 0.01 + this.random() ** 2 * 0.032, age: 0,
            });
          }
        }
      }
    }
  }

  /** A foot that was coming down and has stopped, or is moving fast along the ground. */
  private maybeStep(trail: Trail, index: number, before: Mark, now: Mark): void {
    const landed = before.vy > 0.17 && now.vy < 0.08;
    const sliding = Math.abs(now.vx) > 0.6;
    if (!landed && !sliding) return;
    if (this.state.time - (trail.stepped.get(index) ?? -1) < 0.22) return;
    trail.stepped.set(index, this.state.time);
    this.ripple(now.x, now.y, landed ? Math.min(1.5, 0.7 + before.vy) : 0.6, 0.3);
  }

  /** A fast hand sends out a round ring of light. */
  private splash(trail: Trail, index: number, now: Mark): void {
    if (this.state.time - (trail.stepped.get(index) ?? -1) < 0.45) return;
    trail.stepped.set(index, this.state.time);
    this.ripple(now.x, now.y, 0.55, 1);
  }

  private ripple(x: number, y: number, strength: number, flat: number): void {
    if (this.state.ripples.length < 40) this.state.ripples.push({ x, y, age: 0, strength, flat });
  }
}

const sure = (joint: Joint | undefined): joint is Joint => joint !== undefined && joint.score >= SURE;
const isWrist = (index: number): boolean => WRISTS.some((w) => w === index);
const isAnkle = (index: number): boolean => ANKLES.some((a) => a === index);
const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));

function middle(trail: Trail): { x: number; y: number } | null {
  const marks = HIPS.flatMap((h) => trail.marks.get(h) ?? []);
  const use = marks.length > 0 ? marks : [...trail.marks.values()];
  if (use.length === 0) return null;
  return { x: use.reduce((s, m) => s + m.x, 0) / use.length, y: use.reduce((s, m) => s + m.y, 0) / use.length };
}

function closest(points: { x: number; y: number }[], fish: Fish): { dx: number; dy: number; distance: number } | null {
  let best: { dx: number; dy: number; distance: number } | null = null;
  for (const p of points) {
    const dx = p.x - fish.x, dy = p.y - fish.y, distance = Math.max(0.01, Math.hypot(dx, dy));
    if (!best || distance < best.distance) best = { dx, dy, distance };
  }
  return best;
}

const LOOKS = [["#ff9a3d", "#fff3c4"], ["#ffe14d", "#ff5a7a"], ["#63f5e2", "#f2fffd"], ["#ff7bc0", "#ffe9a8"]] as const;

/** Bold shapes with a dark rim, because small detail is lost on a building. */
export function drawPlay(ctx: CanvasRenderingContext2D, state: PlayState, height: number): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.globalCompositeOperation = "lighter";
  for (const r of state.ripples) {
    const t = r.age / RIPPLE_LIFE;
    for (const lag of [0, 0.16, 0.32]) {
      const grown = t - lag;
      if (grown <= 0) continue;
      const radius = (0.04 + grown * 0.55 * r.strength) * height;
      ctx.strokeStyle = `rgba(150, 255, 240, ${(1 - t) ** 0.7 * (1 - lag)})`;
      ctx.lineWidth = 0.034 * height * (1 - t) + 4;
      ctx.beginPath();
      ctx.ellipse(r.x * height, r.y * height, radius, radius * r.flat, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalCompositeOperation = "source-over";
  for (const fish of state.fish) drawFish(ctx, fish, state.time, height);
  for (const b of state.bubbles) {
    const radius = b.r * height * Math.min(1, 0.5 + b.age * 4);
    const x = b.x * height, y = b.y * height;
    ctx.globalAlpha = Math.min(1, (5 - b.age) * 1.5);
    ctx.fillStyle = "rgba(150, 240, 255, 0.35)";
    ctx.strokeStyle = "#e8fdff";
    ctx.lineWidth = Math.max(2, radius * 0.22);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x - radius * 0.35, y - radius * 0.35, radius * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFish(ctx: CanvasRenderingContext2D, fish: Fish, time: number, height: number): void {
  const s = fish.size * height;
  const speed = Math.hypot(fish.vx, fish.vy);
  const wag = Math.sin(time * (7 + speed * 14) + fish.phase) * 0.35;
  const [body, stripe] = LOOKS[fish.look % LOOKS.length] ?? LOOKS[0];
  ctx.save();
  ctx.translate(fish.x * height, fish.y * height);
  if (fish.vx < 0) ctx.scale(-1, 1);
  ctx.rotate(clamp(Math.atan2(fish.vy, Math.abs(fish.vx) + 0.05), -0.7, 0.7));
  ctx.lineJoin = "round";
  ctx.lineWidth = s * 0.16;
  ctx.strokeStyle = "#071026";
  ctx.fillStyle = stripe;
  ctx.beginPath();
  ctx.moveTo(-s * 0.75, 0);
  ctx.lineTo(-s * 1.55, s * (-0.6 + wag));
  ctx.lineTo(-s * 1.3, s * wag * 0.7);
  ctx.lineTo(-s * 1.55, s * (0.6 + wag));
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(0, 0, s, s * 0.62, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fill();
  ctx.fillStyle = stripe;
  ctx.beginPath();
  ctx.ellipse(-s * 0.05, 0, s * 0.16, s * 0.56, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(s * 0.52, -s * 0.14, s * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#071026";
  ctx.beginPath();
  ctx.arc(s * 0.57, -s * 0.14, s * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
