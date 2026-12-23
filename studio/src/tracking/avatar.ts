import type { Person, TrackingSetup } from "../shared/types";
import type { Point } from "./geometry";
import { figureHeight } from "./place";
import { buildFigure, type Figure, type Limb } from "./pose";

/** Pure white rim outside a dark rim: one of them stands out against any part of the show. */
const LIGHT = "#ffffff", DARK = "#0b1030";
/** Main and second colour for each person in turn. */
const COLOURS: readonly (readonly [string, string])[] = [
  ["#ffd61f", "#ff5a36"], ["#ff4fa8", "#ffe14d"], ["#8dff3f", "#ff7ad9"], ["#ff8a1f", "#fff066"],
];

type Shape =
  | { kind: "line"; points: Point[]; width: number; colour: string }
  | { kind: "area"; path: Path2D; colour: string };

/** Draws one person on a canvas that covers the front wall picture. */
export function drawAvatar(
  ctx: CanvasRenderingContext2D,
  person: Person,
  setup: TrackingSetup,
  size: { width: number; height: number },
  timeMs: number,
): void {
  const h = figureHeight(setup) * size.height;
  const figure = buildFigure(person.wall, size, h);
  if (!figure) return;
  const [main, second] = COLOURS[person.id % COLOURS.length] ?? ["#ffd61f", "#ff5a36"];

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (setup.character) {
    case "diver": drawDiver(ctx, figure, h, main, second, timeMs); break;
    case "star": drawStar(ctx, figure, h, main, second, timeMs); break;
    case "fish": drawFish(ctx, figure, h, main, second, timeMs); break;
    case "stick": drawStick(ctx, figure, h, main, second, timeMs); break;
    default: {
      const _exhaustive: never = setup.character;
      void _exhaustive;
    }
  }
  ctx.restore();
}

function drawStick(ctx: CanvasRenderingContext2D, f: Figure, h: number, main: string, second: string, timeMs: number): void {
  const w = 0.085 * h;
  paint(ctx, h, [
    ...limbs(f, w, main, main),
    line([f.neck, f.hips], w * 1.3, main),
    ...[f.leftArm, f.rightArm, f.leftLeg, f.rightLeg].map((limb) => ball(limb.end, 0.06 * h, second)),
    ball(f.head, 0.15 * h, main),
  ]);
  paint(ctx, h, [ball(f.head, 0.15 * h, main)], false);
  face(ctx, f.head, 0.15 * h, tilt(f), timeMs);
}

function drawDiver(ctx: CanvasRenderingContext2D, f: Figure, h: number, main: string, second: string, timeMs: number): void {
  const w = 0.1 * h;
  const up = tilt(f);
  const tank = (side: number) => {
    const across = turn({ x: side * 0.13 * h, y: 0 }, up);
    return line([shift(f.neck, across), shift(mix(f.neck, f.hips, 0.75), across)], 0.1 * h, "#d9f4ff");
  };
  paint(ctx, h, [tank(-1), tank(1)]);
  paint(ctx, h, [
    ...limbs(f, w, main, main),
    flipper(f.leftLeg, h, second), flipper(f.rightLeg, h, second),
    line([mix(f.neck, f.hips, 0.12), f.hips], 0.2 * h, main),
    ball(f.leftArm.end, 0.06 * h, second), ball(f.rightArm.end, 0.06 * h, second),
    ball(f.head, 0.15 * h, "#ffcf9e"),
  ]);
  paint(ctx, h, [ball(f.head, 0.15 * h, "#ffcf9e")], false);
  ctx.save();
  ctx.translate(f.head.x, f.head.y);
  ctx.rotate(up);
  const r = 0.15 * h;
  stroke(ctx, [{ x: r * 0.95, y: r * 0.45 }, { x: r * 1.25, y: 0 }, { x: r * 1.25, y: -r * 1.3 }], r * 0.42, DARK);
  stroke(ctx, [{ x: r * 0.95, y: r * 0.45 }, { x: r * 1.25, y: 0 }, { x: r * 1.25, y: -r * 1.3 }], r * 0.24, second);
  const mask = new Path2D();
  mask.roundRect(-r * 0.85, -r * 0.6, r * 1.7, r * 0.95, r * 0.35);
  ctx.fillStyle = "#e8fbff";
  ctx.fill(mask);
  ctx.strokeStyle = DARK;
  ctx.lineWidth = r * 0.18;
  ctx.stroke(mask);
  ctx.restore();
  face(ctx, f.head, r, up, timeMs);
}

function drawStar(ctx: CanvasRenderingContext2D, f: Figure, h: number, main: string, second: string, timeMs: number): void {
  const middle = mix(f.neck, f.hips, 0.4);
  const crown = shift(f.head, turn({ x: 0, y: -0.1 * h }, tilt(f)));
  // The body is wide, so arms and legs reach further out than on the other characters.
  const reach = (limb: Limb, more: number): Limb => {
    const out = (p: Point): Point => ({ x: middle.x + (p.x - middle.x) * more, y: p.y });
    return { root: limb.root, middle: out(limb.middle), end: out(limb.end) };
  };
  const all = [reach(f.leftArm, 1.4), reach(f.rightArm, 1.4), reach(f.leftLeg, 1.25), reach(f.rightLeg, 1.25)];
  const arms: Shape[] = all.flatMap((limb) => [
    wedge(middle, limb.middle, 0.12 * h, 0.065 * h, main),
    wedge(limb.middle, limb.end, 0.07 * h, 0.045 * h, main),
  ]);
  paint(ctx, h, [...arms, wedge(middle, crown, 0.15 * h, 0.045 * h, main), ball(middle, 0.17 * h, main)]);
  for (const limb of all) {
    for (const spot of [limb.middle, mix(limb.middle, limb.end, 0.65)]) dot(ctx, spot, 0.028 * h, second);
  }
  dot(ctx, mix(middle, crown, 0.75), 0.035 * h, second);
  face(ctx, middle, 0.16 * h, tilt(f), timeMs);
}

function drawFish(ctx: CanvasRenderingContext2D, f: Figure, h: number, main: string, second: string, timeMs: number): void {
  const up = tilt(f);
  const middle = mix(f.head, f.hips, 0.42);
  const rx = 0.19 * h, ry = 0.3 * h;
  const body = new Path2D();
  body.ellipse(middle.x, middle.y, rx, ry, up, 0, Math.PI * 2);
  const crest = new Path2D();
  const at = (x: number, y: number) => shift(middle, turn({ x: x * rx, y: y * ry }, up));
  polygon(crest, [at(-0.55, -0.75), at(-0.5, -1.25), at(0, -1.45), at(0.5, -1.25), at(0.55, -0.75)]);
  paint(ctx, h, [
    { kind: "area", path: crest, colour: second },
    ...limbs(f, 0.08 * h, main, main),
    fin(f.leftArm, h, second), fin(f.rightArm, h, second),
    flipper(f.leftLeg, h, second), flipper(f.rightLeg, h, second),
    { kind: "area", path: body, colour: main },
  ]);
  for (const y of [0.35, 0.65]) stroke(ctx, [at(-0.6, y - 0.12), at(0, y), at(0.6, y - 0.12)], 0.045 * h, second);
  face(ctx, at(0, -0.3), 0.16 * h, up, timeMs);
}

function limbs(f: Figure, width: number, arm: string, leg: string): Shape[] {
  const all = (limb: Limb, colour: string) => line([limb.root, limb.middle, limb.end], width, colour);
  return [all(f.leftLeg, leg), all(f.rightLeg, leg), all(f.leftArm, arm), all(f.rightArm, arm)];
}

/**
 * Rims first for every shape, then the colours, so the shapes read as one piece.
 * Paint a head a second time without the white rim to keep it apart from arms of the same colour.
 */
function paint(ctx: CanvasRenderingContext2D, h: number, shapes: Shape[], white = true): void {
  const dark = 0.022 * h, light = 0.02 * h;
  for (const [colour, grow] of [[LIGHT, dark + light], [DARK, dark], [null, 0]] as const) {
    if (colour === LIGHT && !white) continue;
    for (const shape of shapes) {
      if (shape.kind === "line") {
        stroke(ctx, shape.points, shape.width + 2 * grow, colour ?? shape.colour);
      } else {
        ctx.fillStyle = colour ?? shape.colour;
        ctx.fill(shape.path);
        if (colour) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = 2 * grow;
          ctx.stroke(shape.path);
        }
      }
    }
  }
}

/** Big eyes that blink and a wide smile. */
function face(ctx: CanvasRenderingContext2D, centre: Point, r: number, angle: number, timeMs: number): void {
  const open = timeMs % 3700 < 140 ? 0.15 : 1;
  ctx.save();
  ctx.translate(centre.x, centre.y);
  ctx.rotate(angle);
  for (const side of [-1, 1]) {
    ctx.fillStyle = LIGHT;
    ctx.strokeStyle = DARK;
    ctx.lineWidth = r * 0.1;
    ctx.beginPath();
    ctx.ellipse(side * r * 0.36, -r * 0.14, r * 0.27, r * 0.32 * open, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = DARK;
    ctx.beginPath();
    ctx.ellipse(side * r * 0.32, -r * 0.1, r * 0.15, r * 0.19 * open, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = DARK;
  ctx.beginPath();
  ctx.arc(0, r * 0.38, r * 0.38, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function line(points: Point[], width: number, colour: string): Shape {
  return { kind: "line", points, width, colour };
}

function ball(centre: Point, radius: number, colour: string): Shape {
  const path = new Path2D();
  path.arc(centre.x, centre.y, radius, 0, Math.PI * 2);
  return { kind: "area", path, colour };
}

/** A limb that is wider at one end, with round ends. */
function wedge(from: Point, to: Point, startWidth: number, endWidth: number, colour: string): Shape {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const path = new Path2D();
  path.arc(from.x, from.y, startWidth, angle + Math.PI / 2, angle - Math.PI / 2);
  path.arc(to.x, to.y, endWidth, angle - Math.PI / 2, angle + Math.PI / 2);
  path.closePath();
  return { kind: "area", path, colour };
}

/** A swim fin that points outwards from the foot. */
function flipper(leg: Limb, h: number, colour: string): Shape {
  const out = Math.sign(leg.end.x - leg.root.x) || 1;
  const { x, y } = leg.end;
  const path = new Path2D();
  polygon(path, [
    { x: x - out * 0.05 * h, y: y - 0.04 * h }, { x: x + out * 0.05 * h, y: y - 0.05 * h },
    { x: x + out * 0.18 * h, y: y + 0.01 * h }, { x: x + out * 0.17 * h, y: y + 0.05 * h },
    { x: x - out * 0.05 * h, y: y + 0.05 * h },
  ]);
  return { kind: "area", path, colour };
}

/** A fan at the hand, spread along the forearm. */
function fin(arm: Limb, h: number, colour: string): Shape {
  const angle = Math.atan2(arm.end.y - arm.middle.y, arm.end.x - arm.middle.x);
  const at = (x: number, y: number) => shift(arm.end, turn({ x: x * h, y: y * h }, angle));
  const path = new Path2D();
  polygon(path, [at(-0.07, -0.03), at(0.08, -0.09), at(0.05, 0), at(0.08, 0.09), at(-0.07, 0.03)]);
  return { kind: "area", path, colour };
}

function polygon(path: Path2D, points: Point[]): void {
  points.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
  path.closePath();
}

function stroke(ctx: CanvasRenderingContext2D, points: Point[], width: number, colour: string): void {
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, centre: Point, radius: number, colour: string): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(centre.x, centre.y, radius, 0, Math.PI * 2);
  ctx.fill();
}

const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const shift = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const turn = (p: Point, angle: number): Point => ({
  x: p.x * Math.cos(angle) - p.y * Math.sin(angle), y: p.x * Math.sin(angle) + p.y * Math.cos(angle),
});
/** Lean of the spine from upright, in radians. */
const tilt = (f: Figure): number => Math.atan2(f.neck.x - f.hips.x, f.hips.y - f.neck.y);
