import type { Joint, Person, TrackingSetup } from "../shared/types";
import { JointSmoother } from "./filter";
import { measureBody, standsOnGround, type Body, type Point } from "./geometry";
import { placeOnWall } from "./place";

/** A person keeps their slot this long after they were last seen. */
export const HOLD_MS = 1500;
/** Someone new must be seen this many times first, so one false detection cannot take the slot. */
const CONFIRM_HITS = 3;
const UNCONFIRMED_MS = 1000;
/** In wall mode a followed person may jump above the ground line for this long. */
const AIRBORNE_MS = 1000;

export interface Track {
  id: number;
  firstMs: number;
  lastMs: number;
  groundedMs: number;
  hits: number;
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

  step(poses: Joint[][], timeMs: number, setup: TrackingSetup, aspect: number): Person[] {
    const bodies = distinct(poses.map((joints) => measureBody(joints, aspect)).filter((body) => body !== null), aspect);
    const grounded = new Map(bodies.map((body) => [body, setup.mode === "elsewhere" || standsOnGround(body, setup.wallCorners)]));

    const pairs = this.tracks.flatMap((track) =>
      bodies
        .filter((body) => grounded.get(body) || timeMs - track.groundedMs < AIRBORNE_MS)
        .map((body) => ({ track, body, cost: matchCost(track, body, timeMs, aspect) })),
    ).filter((pair) => pair.cost < Infinity).sort((a, b) => a.cost - b.cost);

    const usedTracks = new Set<Track>();
    const usedBodies = new Set<Body>();
    for (const { track, body } of pairs) {
      if (usedTracks.has(track) || usedBodies.has(body)) continue;
      usedTracks.add(track);
      usedBodies.add(body);
      follow(track, body, timeMs);
      if (grounded.get(body)) track.groundedMs = timeMs;
    }
    for (const body of bodies) {
      if (!usedBodies.has(body) && grounded.get(body)) this.tracks.push(this.begin(body, timeMs));
    }

    this.tracks = this.tracks.filter((track) =>
      timeMs - track.lastMs <= (track.hits >= CONFIRM_HITS ? HOLD_MS : UNCONFIRMED_MS));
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
      id: this.nextId++, firstMs: timeMs, lastMs: timeMs, groundedMs: timeMs, hits: 1,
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
      .filter((track) => track.hits >= CONFIRM_HITS && timeMs - track.lastMs < 500 && !this.slots.includes(track.id))
      .sort((a, b) => a.firstMs - b.firstMs);
    for (const track of waiting) if (this.slots.length < size) this.slots.push(track.id);
  }
}

/** Distance from the predicted place in body heights, plus a penalty for a change of size. Infinity means impossible. */
function matchCost(track: Track, body: Body, timeMs: number, aspect: number): number {
  const gap = (timeMs - track.lastMs) / 1000;
  const lead = Math.min(gap, 0.4);
  const dx = (body.hip.x - track.hip.x - track.velocity.x * lead) * aspect;
  const dy = body.hip.y - track.hip.y - track.velocity.y * lead;
  const distance = Math.hypot(dx, dy) / track.height;
  const size = Math.abs(Math.log(body.height / track.height));
  return distance < 0.45 + 0.8 * Math.min(gap, 1) && size < 0.6 ? distance + 0.7 * size : Infinity;
}

function follow(track: Track, body: Body, timeMs: number): void {
  const dt = Math.max(0.001, (timeMs - track.lastMs) / 1000);
  const ease = (seconds: number) => 1 - Math.exp(-dt / seconds);
  track.velocity.x += ease(0.15) * ((body.hip.x - track.hip.x) / dt - track.velocity.x);
  track.velocity.y += ease(0.15) * ((body.hip.y - track.hip.y) / dt - track.velocity.y);
  track.hip = body.hip;
  // Bending makes a body look shorter, so the estimate shrinks slowly and grows faster.
  track.height += ease(body.height > track.height ? 0.4 : 3) * (body.height - track.height);
  const floor = floorOf(body);
  track.floor += ease(floor > track.floor ? 0.1 : 0.8) * (floor - track.floor);
  track.joints = track.smoother.next(body.joints, timeMs);
  track.lastMs = timeMs;
  track.hits++;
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
