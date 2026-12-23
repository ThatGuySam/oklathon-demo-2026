// The building and its surroundings as plain meshes. Ported from show/building.py.
import { BufferGeometry, Float32BufferAttribute } from "three";
import type { Vec3, Wall } from "../shared/types";
import * as g from "./geometry";
import { cross, dot, sub, unit } from "./optics";

/** Small repeatable generator, so the town and trees never move. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Eight = [Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3];

export class Batch {
  private positions: number[] = [];
  private normals: number[] = [];

  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, away?: Vec3): void {
    let n = unit(cross(sub(b, a), sub(c, a)));
    let ring = [a, b, c, d] as const;
    if (away) {
      const middle: Vec3 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2];
      if (dot(n, sub(middle, away)) < 0) {
        n = [-n[0], -n[1], -n[2]];
        ring = [d, c, b, a];
      }
    }
    for (const i of [0, 1, 2, 0, 2, 3] as const) {
      this.positions.push(...ring[i]);
      this.normals.push(...n);
    }
  }

  /** Bottom ring, then the matching top ring. Faces are turned outward here, so ring direction does not matter. */
  hexa(p: Eight): void {
    const centre: Vec3 = [0, 0, 0];
    for (const v of p) for (const k of [0, 1, 2] as const) centre[k] += v[k] / 8;
    this.quad(p[0], p[1], p[2], p[3], centre);
    this.quad(p[4], p[5], p[6], p[7], centre);
    this.quad(p[0], p[1], p[5], p[4], centre);
    this.quad(p[1], p[2], p[6], p[5], centre);
    this.quad(p[2], p[3], p[7], p[6], centre);
    this.quad(p[3], p[0], p[4], p[7], centre);
  }

  box(a: Vec3, b: Vec3): void {
    const [x0, y0, z0] = a, [x1, y1, z1] = b;
    this.hexa([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    return geometry;
  }
}

export const KINDS = ["concrete", "paving", "asphalt", "trim", "glass", "lamp", "town", "paint", "leaf", "citylight"] as const;
export type Kind = (typeof KINDS)[number];

function elevation(parts: Record<Kind, Batch>, wall: Wall): void {
  const block = (batch: Batch, u0: number, u1: number, o0: number, o1: number, y0: number, y1: number) =>
    batch.box(g.onWall(wall, u0, o0, y0), g.onWall(wall, u1, o1, y1));
  const { concrete, trim, glass } = parts;
  const top = wall === "east" ? g.ROOF : g.SOFFIT;
  const holes = g.openings(wall);
  const last = g.PANELS * 2;

  for (let i = 0; i <= last; i++) {
    const a = i === 0 ? 0 : (i - 0.5) * g.PITCH;
    const b = i === last ? g.LENGTH : (i + 0.5) * g.PITCH;
    const [inner] = g.bay(i);
    const mine = holes.filter((h) => Math.abs(h.left - inner) < 1e-6).sort((p, q) => p.bottom - q.bottom);
    let y = 0;
    for (const { left, right, bottom, top: head, kind } of mine) {
      if (bottom > y) block(concrete, a, b, -0.25, 0, y, bottom);
      block(concrete, a, left, -0.25, 0, bottom, head);
      block(concrete, right, b, -0.25, 0, bottom, head);
      block(glass, left, right, -0.12, -0.1, bottom, head);
      block(trim, left, left + 0.06, -0.12, -0.01, bottom, head);
      block(trim, right - 0.06, right, -0.12, -0.01, bottom, head);
      block(trim, left, right, -0.12, -0.012, head - 0.06, head);
      block(trim, left, right, -0.12, -0.012, bottom, bottom + 0.06);
      if (kind === "door") {
        block(trim, left, right, -0.12, -0.012, 2.12, 2.2);
        block(trim, left + 0.12, left + 0.16, -0.05, 0.02, 0.85, 1.35);
      }
      y = head;
    }
    block(concrete, a, b, -0.25, 0, y, top);
    if (i % 2 === 0 && i > 0 && i < last) block(trim, i * g.PITCH - 0.008, i * g.PITCH + 0.008, 0, 0.004, 0, top);
    if (!mine.some((h) => h.bottom < 3.74 && h.top > 3.74)) block(trim, a, b, 0, 0.003, 3.735, 3.745);
  }
  if (wall === "east") block(concrete, g.LENGTH, g.EAST_LENGTH, -0.25, 0, 0, top);

  const { STEM_ROOT: r, STEM_FRONT: f, STEM_DEPTH: d } = g;
  for (const u of g.stems()) {
    const height = wall === "east" ? g.ROOF - 0.04 : g.SOFFIT;
    const at = (y: number): [Vec3, Vec3, Vec3, Vec3] =>
      [g.onWall(wall, u - r, 0, y), g.onWall(wall, u - f, d, y), g.onWall(wall, u + f, d, y), g.onWall(wall, u + r, 0, y)];
    concrete.hexa([...at(0), ...at(height)]);
    if (wall === "front") {
      const across = (half: number, y: number): [Vec3, Vec3, Vec3, Vec3] =>
        [[u - half, y, g.CANOPY], [u + half, y, g.CANOPY], [u + half, y, d - 0.05], [u - half, y, d - 0.05]];
      concrete.hexa([...across(f, g.BEAM_BOTTOM), ...across(r, g.SOFFIT)]);
    }
  }
}

export function buildSite(): Record<Kind, Batch> {
  const parts = Object.fromEntries(KINDS.map((k) => [k, new Batch()])) as Record<Kind, Batch>;
  const { concrete, paving, asphalt, trim, lamp, town, paint, leaf, citylight } = parts;
  const { LENGTH: L, ROOF, SOFFIT, CANOPY, GROUND, STEM_DEPTH } = g;
  elevation(parts, "front");
  elevation(parts, "east");

  concrete.box([0, SOFFIT, 0], [L, ROOF - 0.06, CANOPY]);
  // OpenStreetMap shows an L shape. The width of the north wing is a guess. It cannot be seen from the audience.
  concrete.box([0.02, 0, -g.WEST_LENGTH], [L - 0.26, ROOF - 0.02, -0.26]);
  concrete.box([L / 2, 0, -g.EAST_LENGTH], [L - 0.26, ROOF - 0.02, -g.WEST_LENGTH + 0.1]);

  trim.box([-0.04, ROOF - 0.2, CANOPY], [L + 0.06, ROOF, CANOPY + 0.05]);
  trim.box([L, ROOF - 0.2, 0], [L + 0.06, ROOF, CANOPY]);
  trim.box([-0.04, ROOF - 0.2, 0], [0, ROOF, CANOPY]);
  trim.box([L - 0.02, ROOF - 0.05, -g.EAST_LENGTH], [L + STEM_DEPTH + 0.05, ROOF + 0.03, 0]);
  trim.box([L + STEM_DEPTH - 0.05, 0, -0.15], [L + STEM_DEPTH + 0.05, ROOF + 0.12, -0.05]);

  for (const [x, , z] of g.canopyLamps()) lamp.box([x - 0.09, SOFFIT - 0.1, z - 0.09], [x + 0.09, SOFFIT - 0.02, z + 0.09]);

  paving.box([-1, GROUND, -0.1], [L + 1.9, 0, 1.75]);
  paving.box([L, GROUND, -g.EAST_LENGTH - 2], [L + 1.9, 0, -0.1]);
  asphalt.quad([-120, GROUND, 120], [150, GROUND, 120], [150, GROUND, -140], [-120, GROUND, -140], [14, -50, 0]);

  for (let i = 0; i < 12; i++) {
    const x = 0.6 + i * 2.6;
    paint.box([x - 0.05, GROUND, 2.9], [x + 0.05, GROUND + 0.004, 8]);
    if (i < 11 && i !== 4) {
      const ring = (inset: number, y: number): [Vec3, Vec3, Vec3, Vec3] =>
        [[x + 0.4 + inset, y, 2.4 + inset], [x + 2.2 - inset, y, 2.4 + inset], [x + 2.2 - inset, y, 2.62 - inset], [x + 0.4 + inset, y, 2.62 - inset]];
      paving.hexa([...ring(0, GROUND), ...ring(0.05, 0)]);
    }
  }
  for (let i = 0; i < 10; i++) {
    const z = 1 - i * 2.7;
    paint.box([L + 3.2, GROUND, z - 0.05], [L + 8.2, GROUND + 0.004, z + 0.05]);
  }

  // Low neighbours and trees, so the horizon is not empty. They are scenery, not a survey.
  const random = seeded(46);
  const between = (a: number, b: number) => a + (b - a) * random();
  const bell = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  for (let i = 0; i < 70; i++) {
    const angle = between(-0.15, Math.PI + 0.15), far = between(60, 105);
    const x = 14 + far * Math.cos(angle), z = -12 - far * Math.sin(angle);
    const w = between(5, 13), d = between(5, 10), h = between(3, 8);
    // Keeps clear of the lot, where a projector for the east wall stands about 50 m out.
    if (x + w > -30 && x - w < 95 && z + d > -38) {
      random(); random(); random();
      continue;
    }
    town.box([x - w, GROUND, z - d], [x + w, h, z + d]);
    if (random() < 0.7) {
      const lx = x + between(-w, w) * 0.8, ly = between(1.2, h * 0.8);
      citylight.box([lx - 0.35, ly, z + d + 0.02], [lx + 0.35, ly + 0.6, z + d + 0.06]);
    }
  }
  town.box([-27, GROUND, -20], [-9, 3.6, -6]);

  for (const [x, z, s] of [[-7.5, -3.5, 1], [-14, -14, 1.4], [44, -27, 1.5], [52, -15, 1.2], [38, -36, 1.7]] as const) {
    town.box([x - 0.12 * s, GROUND, z - 0.12 * s], [x + 0.12 * s, 2.4 * s, z + 0.12 * s]);
    for (let i = 0; i < 900; i++) {
      const v = unit([bell(), bell() * 0.75, bell()]);
      const r = random() ** 0.4 * 2 * s;
      const p: Vec3 = [x + v[0] * r, 3.4 * s + v[1] * r, z + v[2] * r];
      const n1 = unit([bell(), bell(), bell()]);
      const n2 = unit(cross(n1, Math.abs(n1[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const size = between(0.09, 0.2) * s;
      const at = (n: Vec3, k: number): Vec3 => [p[0] + n[0] * k, p[1] + n[1] * k, p[2] + n[2] * k];
      leaf.quad(at(n1, -size), at(n2, size * 0.6), at(n1, size), at(n2, -size * 0.6));
    }
  }
  return parts;
}
