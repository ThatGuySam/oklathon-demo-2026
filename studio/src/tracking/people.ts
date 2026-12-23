import type { Joint, Person, TrackingSetup } from "../shared/types";
import { JointSmoother } from "./filter";
import { measureBody, standsOnGround, type Body, type Point } from "./geometry";
import { placeOnWall, WHOLE, type Region } from "./place";

/** A person keeps their slot this long after they were last seen. */
export const HOLD_MS = 1500;
/** Someone new must be seen this many times first, so one false detection cannot take the slot. */
const CONFIRM_HITS = 3;
/** Wall mode asks for more. The model now and then sees a body in the projected picture, but not many times running. */
const CONFIRM_HITS_WALL = 6;
const MAX_MISSES = 3;
const UNCONFIRMED_MS = 1000;
/** Someone hidden behind another person keeps their slot longer, up to this much more. */
const HIDDEN_MS = 1500;
/** Cost of leaving a track or a body without a partner. A little more than the worst allowed match. */
const ALONE = 1;
/** In wall mode a followed person may jump above the ground line for this long. */
const AIRBORNE_MS = 1000;

export interface Track {
  id: number;
  firstMs: number;
  lastMs: number;
  groundedMs: number;
  /** Last time someone nearer the camera stood where this person should be. */
  hiddenMs: number;
  hits: number;
  /** Times we looked at this place and saw nobody, before this person was confirmed. */
  misses: number;
  confirmed: boolean;
  hip: Point;
  velocity: Point;
  height: number;
  /** Image y of the ground under this person. It moves slowly, so a jump shows as a jump. */
  floor: number;
  joints: Joint[];
  smoother: JointSmoother;
}

/**
 * Follows everyone in view, but reports only the people who hold a slot.
 * Following the others matters: a passer-by keeps their own track, so they cannot be mistaken for the first person.
 */
export class PeopleTracker {
  private tracks: Track[] = [];
  private slots: number[] = [];
  private nextId = 1;

  reset(): void {
    this.tracks = [];
    this.slots = [];
  }

  /** Everyone worth looking at closely: slot holders first, then newcomers. */
  followed(): Track[] {
    const holders = this.holders();
    return [...holders, ...this.tracks.filter((track) => !holders.includes(track))];
  }

  /** `region` is the part of the image the poses came from, so a person outside it is not counted as missing. */
  step(poses: Joint[][], timeMs: number, setup: TrackingSetup, aspect: number, region: Region = WHOLE): Person[] {
    const bodies = distinct(poses.map((joints) => measureBody(joints, aspect)).filter((body) => body !== null), aspect);
    const grounded = new Map(bodies.map((body) => [body, setup.mode === "elsewhere" || standsOnGround(body, setup.wallCorners)]));

    // Wall mode looks at one crop at a time. A person outside it was not looked for, so nobody in it can be them.
    const looked = this.tracks.map((track) => contains(region, predict(track, timeMs)));
    const costs = this.tracks.map((track, i) => bodies.map((body) =>
      (looked[i] && (grounded.get(body) || timeMs - track.groundedMs < AIRBORNE_MS) ? matchCost(track, body, timeMs, aspect) : Infinity)));
    const choice = assign(costs);
    const lost = this.tracks.filter((track, i) => choice[i] === -1 && looked[i] && track.confirmed);
    // Decide this for everyone first, because following a body moves its track.
    const merged = this.tracks.map((_, i) => {
      const body = bodies[choice[i] ?? -1];
      return body !== undefined && lost.some((other) => gapBetween(other, body, timeMs, aspect) < 0.6 * other.height);
    });
    const enough = setup.mode === "wall" ? CONFIRM_HITS_WALL : CONFIRM_HITS;
    this.tracks.forEach((track, i) => {
      const body = bodies[choice[i] ?? -1];
      if (!body) {
        if (looked[i]) track.misses++;
        return;
      }
      follow(track, body, timeMs, merged[i] ?? false);
      track.confirmed ||= track.hits >= enough;
      if (grounded.get(body)) track.groundedMs = timeMs;
    });
    for (const track of lost) {
      if (bodies.some((body) => gapBetween(track, body, timeMs, aspect) < 0.4 * body.height && floorOf(body) > track.floor)) track.hiddenMs = timeMs;
    }
    bodies.forEach((body, i) => {
      if (!choice.includes(i) && grounded.get(body)) this.tracks.push(this.begin(body, timeMs));
    });

    this.tracks = this.tracks.filter((track) => {
      if (!track.confirmed) return timeMs - track.lastMs <= UNCONFIRMED_MS && track.misses < MAX_MISSES;
      const from = Math.max(track.lastMs, Math.min(track.hiddenMs, track.lastMs + HIDDEN_MS));
      return timeMs - from <= HOLD_MS;
    });
    this.fillSlots(timeMs, Math.max(1, Math.floor(setup.maxPeople)));

    return this.holders().map((track) => ({
      id: track.id,
      joints: track.joints,
      wall: placeOnWall(track, setup, aspect),
      seenMs: timeMs - track.firstMs,
    }));
  }

  private begin(body: Body, timeMs: number): Track {
    const smoother = new JointSmoother();
    return {
      id: this.nextId++, firstMs: timeMs, lastMs: timeMs, groundedMs: timeMs, hiddenMs: 0, hits: 1, misses: 0, confirmed: false,
      hip: body.hip, velocity: { x: 0, y: 0 }, height: body.height, floor: floorOf(body),
      joints: smoother.next(body.joints, timeMs), smoother,
    };
  }

  private holders(): Track[] {
    return this.slots.map((id) => this.tracks.find((track) => track.id === id)).filter((track) => track !== undefined);
  }

  private fillSlots(timeMs: number, size: number): void {
    this.slots = this.holders().slice(0, size).map((track) => track.id);
    const waiting = this.tracks
      .filter((track) => track.confirmed && timeMs - track.lastMs < 500 && !this.slots.includes(track.id))
      .sort((a, b) => a.firstMs - b.firstMs);
    for (const track of waiting) if (this.slots.length < size) this.slots.push(track.id);
  }
}

/** Where this person should be now if they kept walking. */
function predict(track: Track, timeMs: number): Point {
  const hidden = track.hiddenMs > track.lastMs;
  const lead = Math.min((timeMs - track.lastMs) / 1000, hidden ? HIDDEN_MS / 1000 : 1);
  return { x: track.hip.x + track.velocity.x * lead, y: track.hip.y + track.velocity.y * Math.min(lead, 0.2) };
}

/** How far a body stands to the side of a person's expected place. */
function gapBetween(track: Track, body: Body, timeMs: number, aspect: number): number {
  return Math.abs(body.hip.x - predict(track, timeMs).x) * aspect;
}

/**
 * The best body for each track, or -1. It looks at all pairs together. Taking the closest pair first
 * would swap two people who pass each other.
 */
function assign(costs: number[][]): number[] {
  let best = Infinity, answer = costs.map(() => -1);
  const current = [...answer];
  const used = new Set<number>();
  const visit = (i: number, total: number) => {
    if (total >= best) return;
    const row = costs[i];
    if (!row) { best = total; answer = [...current]; return; }
    const order = row.map((cost, body) => ({ cost, body })).filter(({ cost, body }) => cost < Infinity && !used.has(body)).sort((a, b) => a.cost - b.cost);
    for (const { cost, body } of order) {
      used.add(body);
      current[i] = body;
      visit(i + 1, total + cost);
      used.delete(body);
    }
    current[i] = -1;
    visit(i + 1, total + 2 * ALONE);
  };
  visit(0, 0);
  return answer;
}

/** Distance from the predicted place in body heights, plus a penalty for a change of size. Infinity means impossible. */
function matchCost(track: Track, body: Body, timeMs: number, aspect: number): number {
  const gap = (timeMs - track.lastMs) / 1000;
  const expected = predict(track, timeMs);
  const distance = Math.hypot((body.hip.x - expected.x) * aspect, body.hip.y - expected.y) / track.height;
  const size = Math.abs(Math.log(body.height / track.height));
  // Feet rise in a jump, but they do not suddenly sink. If they do, this is someone nearer the camera.
  const sink = body.foot ? (body.foot.y - track.floor) / track.height : 0;
  const reach = Math.min(gap, 1);
  if (distance >= 0.45 + 0.8 * reach || size >= 0.6 || sink >= 0.3 + 0.5 * reach) return Infinity;
  // Smaller, higher on the ground and off to the side means someone else, further away. Without the side step it may be
  // the same person after one bad reading, and refusing them would lose them for good.
  if (distance >= 0.3 && size + Math.max(0, -sink) >= 0.5) return Infinity;
  return distance + 0.7 * size + (sink > 0 ? 1.5 : 0.6) * Math.abs(sink);
}

/**
 * `merged` means two people are so close that the model sees one body, and it may be the other person.
 * The track then keeps most of its own speed, so it leaves on the right side when they part.
 */
function follow(track: Track, body: Body, timeMs: number, merged: boolean): void {
  const dt = Math.max(0.001, (timeMs - track.lastMs) / 1000);
  const ease = (seconds: number) => 1 - Math.exp(-dt / seconds);
  if (merged) {
    const expected = predict(track, timeMs);
    track.hip = { x: expected.x + 0.3 * (body.hip.x - expected.x), y: body.hip.y };
  } else {
    // The first few sightings share equal weight, so a new person's speed is right at once.
    const share = Math.max(ease(0.4), 1 / track.hits);
    track.velocity.x += share * ((body.hip.x - track.hip.x) / dt - track.velocity.x);
    track.velocity.y += share * ((body.hip.y - track.hip.y) / dt - track.velocity.y);
    track.hip = body.hip;
  }
  // Bending makes a body look shorter, so the estimate shrinks slowly and grows faster.
  track.height += ease(body.height > track.height ? 0.4 : 3) * (body.height - track.height);
  const floor = floorOf(body);
  track.floor += ease(floor > track.floor ? 0.1 : 0.8) * (floor - track.floor);
  track.joints = track.smoother.next(body.joints, timeMs);
  track.lastMs = timeMs;
  track.hits++;
}

function contains(region: Region, point: Point): boolean {
  return point.x >= region.x && point.x <= region.x + region.width && point.y >= region.y && point.y <= region.y + region.height;
}

function floorOf(body: Body): number {
  return body.foot?.y ?? body.hip.y + 0.52 * body.height;
}

/** The model sometimes reports one person twice. */
function distinct(bodies: Body[], aspect: number): Body[] {
  return bodies.filter((body, i) => !bodies.slice(0, i).some((other) =>
    Math.hypot((body.hip.x - other.hip.x) * aspect, body.hip.y - other.hip.y) < 0.1 * other.height
    && Math.abs(Math.log(body.height / other.height)) < 0.2));
}
