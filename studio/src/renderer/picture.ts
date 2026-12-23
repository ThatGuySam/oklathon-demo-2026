// The picture for both walls. The preview and every output draw it with this one class.
import type { Flash } from "./link";
import type { Person, Settings, Wall } from "../shared/types";
import { BEAM_BOTTOM, LENGTH, PICTURE_H, PICTURE_PX, openings, stems } from "../scene/geometry";
import { drawAvatar } from "../tracking/avatar";
import { drawPlay, type PlayState } from "./play";

/** scripts/studio/fetch-media.ts puts the file here. */
const BUILT_IN = "./media/starspace-show.mp4";
const { width: W, height: H } = PICTURE_PX;

export interface PictureFrame { people: Person[]; play: PlayState | null; timeMs: number; flash?: Flash }

export class Picture {
  readonly front = canvas();
  readonly east = canvas();
  readonly video = document.createElement("video");
  /** Plain sentence for the panel, or null when the show video is fine. */
  problem: string | null = null;
  private readonly frontCtx = context(this.front);
  private readonly eastCtx = context(this.east);
  private patterns = new Map<Wall, HTMLCanvasElement>();
  private loaded = "";
  private drawnTest: "" | "front" | "both" = "";

  constructor(private readonly onChange: () => void = () => undefined) {
    this.video.loop = true;
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.preload = "auto";
    // A graphics reset empties every canvas, and the video only fills these again when it moves.
    for (const of of [this.front, this.east]) of.addEventListener("contextrestored", () => this.redraw());
    this.video.addEventListener("loadeddata", () => { this.problem = null; this.onChange(); });
    this.video.addEventListener("error", () => {
      this.problem = this.loaded === BUILT_IN
        ? "The show video is not installed. A simple moving sea is shown instead. Choose a video file, or fetch the show first."
        : "This video file could not be opened. Choose another one.";
      this.onChange();
    });
  }

  apply(settings: Settings): void {
    const { show, view } = settings;
    // The test picture needs no video, so a missing file cannot get in the way of lining up.
    if (view.testPattern && !this.loaded) return;
    const source = show.source === "built-in" ? BUILT_IN : show.source;
    if (source !== this.loaded) {
      this.loaded = source;
      this.video.src = source;
    }
    this.video.volume = Math.min(1, Math.max(0, show.volume));
    if (show.playing && this.video.paused) void this.play();
    if (!show.playing && !this.video.paused) this.video.pause();
  }

  private async play(): Promise<void> {
    try {
      await this.video.play();
    } catch {
      // The error event explains a bad file. A blocked autoplay starts with the next click on Play.
    }
  }

  get ready(): boolean {
    return this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && this.problem === null;
  }

  /** Call after a graphics reset. The next draw() then starts from nothing. */
  redraw(): void {
    this.patterns.clear();
    this.drawnTest = "";
  }

  /** Returns false when nothing changed, so the caller can skip the upload to the graphics card. */
  draw(settings: Settings, frame: PictureFrame, withEast: boolean): boolean {
    if (frame.flash) {
      for (const ctx of withEast ? [this.frontCtx, this.eastCtx] : [this.frontCtx]) {
        ctx.fillStyle = frame.flash === "white" ? "#fff" : "#000";
        ctx.fillRect(0, 0, W, H);
      }
      this.drawnTest = "";
      return true;
    }
    const calm = frame.people.length === 0 && frame.play === null;
    const test = settings.view.testPattern ? (withEast ? "both" : "front") : "";
    if (test && calm && this.drawnTest === test) return false;
    // A video has no picture for a moment while it loops or seeks. Keep the last one up.
    if (!test && !this.ready && this.problem === null) return false;
    this.drawnTest = calm ? test : "";

    const ctx = this.frontCtx;
    if (test) {
      ctx.drawImage(this.pattern("front"), 0, 0);
      if (withEast) this.eastCtx.drawImage(this.pattern("east"), 0, 0);
    } else if (this.ready) {
      ctx.drawImage(this.video, 0, 0, W, H);
    } else {
      sea(ctx, frame.timeMs / 1000);
    }
    if (withEast && !test) {
      // The front picture continues around the corner as its own mirror image, so the seam always matches.
      this.eastCtx.setTransform(-1, 0, 0, 1, W, 0);
      this.eastCtx.drawImage(this.front, 0, 0);
      this.eastCtx.setTransform(1, 0, 0, 1, 0, 0);
    }
    if (frame.play) drawPlay(ctx, frame.play, H);
    for (const person of frame.people) drawAvatar(ctx, person, settings.tracking, PICTURE_PX, frame.timeMs);
    return true;
  }

  private pattern(wall: Wall): HTMLCanvasElement {
    const known = this.patterns.get(wall);
    if (known) return known;
    const made = canvas();
    testPattern(context(made), wall);
    this.patterns.set(wall, made);
    return made;
  }
}

function canvas(): HTMLCanvasElement {
  const made = document.createElement("canvas");
  made.width = W;
  made.height = H;
  return made;
}

function context(of: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = of.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("This computer cannot draw the picture. Update the graphics driver.");
  return ctx;
}

/** The layout of show/align.py: stems white, openings orange, canopy beams green, edge cyan. */
function testPattern(ctx: CanvasRenderingContext2D, wall: Wall): void {
  const px = (along: number): number => (along / LENGTH) * W;
  const py = (up: number): number => (1 - up / PICTURE_H) * H;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 4;
  ctx.font = "700 44px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  stems().forEach((x, i) => {
    line(ctx, px(x), py(0), px(x), py(BEAM_BOTTOM));
    ctx.fillStyle = "#000";
    ctx.fillRect(px(x) - 34, py(3.2) - 30, 68, 60);
    ctx.fillStyle = "#fff";
    ctx.fillText(String(i + 1), px(x), py(3.2));
  });
  ctx.strokeStyle = "#ff9628";
  ctx.lineWidth = 6;
  for (const o of openings(wall)) ctx.strokeRect(px(o.left), py(o.top), px(o.right) - px(o.left), py(o.bottom) - py(o.top));
  ctx.strokeStyle = "#50ff50";
  line(ctx, 0, py(BEAM_BOTTOM), W, py(BEAM_BOTTOM));
  ctx.strokeStyle = "#0ff";
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, W - 8, H - 8);

  // Grey steps for judging black level and overlap by eye.
  for (let i = 0; i < 9; i++) {
    const v = Math.round((i / 8) * 255);
    ctx.fillStyle = `rgb(${v} ${v} ${v})`;
    ctx.fillRect(W / 2 - 360 + i * 80, 34, 80, 76);
  }
  ctx.fillStyle = "#fff";
  ctx.font = "700 40px system-ui, sans-serif";
  ctx.fillText(wall === "front" ? "FRONT WALL" : "EAST WALL", W * 0.25, 72);
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/** Stands in for a missing show video. The panel says so. */
function sea(ctx: CanvasRenderingContext2D, t: number): void {
  const back = ctx.createLinearGradient(0, 0, 0, H);
  back.addColorStop(0, "#0a1440");
  back.addColorStop(0.44, "#1b4a9c");
  back.addColorStop(0.5, "#12b5bd");
  back.addColorStop(1, "#04505f");
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, W, H);
  ctx.lineJoin = "round";
  for (let k = 0; k < 4; k++) {
    ctx.strokeStyle = `rgba(210, 255, 250, ${0.75 - k * 0.16})`;
    ctx.lineWidth = 13 - k * 2;
    ctx.beginPath();
    for (let x = -20; x <= W + 20; x += 30) {
      const y = H * (0.47 + k * 0.035) + Math.sin(x * 0.004 + t * (0.8 + k * 0.15) + k) * 22 + Math.sin(x * 0.011 - t * 1.1 + k * 2) * 9;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}
