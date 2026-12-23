import type { Joint } from "../shared/types";

/** One Euro filter (Casiez, Roussel and Vogel, 2012): heavy smoothing when still, little lag when moving. */
export class OneEuro {
  private value: number | null = null;
  private slope = 0;
  private lastMs = 0;

  constructor(
    private readonly minCutoff = 1.2,
    private readonly beta = 20,
    private readonly slopeCutoff = 3,
  ) {}

  next(raw: number, timeMs: number): number {
    if (this.value === null) {
      this.value = raw;
      this.lastMs = timeMs;
      return raw;
    }
    const dt = (timeMs - this.lastMs) / 1000;
    if (dt <= 0) return this.value;
    this.lastMs = timeMs;
    this.slope += alpha(this.slopeCutoff, dt) * ((raw - this.value) / dt - this.slope);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.slope);
    this.value += alpha(cutoff, dt) * (raw - this.value);
    return this.value;
  }
}

function alpha(cutoff: number, dt: number): number {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
}

/** Joints below this score are guesses. They are held, not followed. */
export const LOW_SCORE = 0.3;

/** Smooths one person's joints. Units are image fractions, so beta is large. */
export class JointSmoother {
  private filters: { x: OneEuro; y: OneEuro; z: OneEuro }[] = [];

  next(joints: Joint[], timeMs: number): Joint[] {
    return joints.map((joint, i) => {
      const f = (this.filters[i] ??= { x: new OneEuro(), y: new OneEuro(), z: new OneEuro(0.6, 2) });
      return {
        x: f.x.next(joint.x, timeMs),
        y: f.y.next(joint.y, timeMs),
        z: f.z.next(joint.z, timeMs),
        score: joint.score,
      };
    });
  }
}
