// Messages from the control window to the outputs, and reports back when an output loses its picture. The app relays them. In a plain browser a BroadcastChannel does.
import type { Person } from "../shared/types";
import type { PlayState } from "./play";

export interface FrameMessage {
  /** Show time in seconds, and whether it is moving. */
  time: number;
  playing: boolean;
  people: Person[];
  /** Null when body tracking is off, so the show plays without fish. */
  play: PlayState | null;
  /** A plain black or white picture, while the camera looks for the wall. */
  flash?: Flash;
}

export type Flash = "black" | "white" | null;

const isFrame = (value: unknown): value is FrameMessage =>
  typeof value === "object" && value !== null &&
  "time" in value && typeof value.time === "number" && "playing" in value && "people" in value && Array.isArray(value.people) && "play" in value;

/** Sent by an output that lost the graphics card, again and again until its picture is back. */
export interface OutputReport { projectorId: string; picture: "lost" | "back" }

const isReport = (value: unknown): value is OutputReport =>
  typeof value === "object" && value !== null && "projectorId" in value && typeof value.projectorId === "string"
  && "picture" in value && (value.picture === "lost" || value.picture === "back");

const tabs = new Map<string, BroadcastChannel>();
const channel = (name = "starspace-frame"): BroadcastChannel => {
  const open = tabs.get(name) ?? new BroadcastChannel(name);
  tabs.set(name, open);
  return open;
};

export function sendFrame(message: FrameMessage): void {
  if (window.studio) window.studio.send("frame", message);
  else channel().postMessage(message);
}

export function onFrame(listener: (message: FrameMessage) => void): void {
  const take = (data: unknown) => { if (isFrame(data)) listener(data); };
  if (window.studio) window.studio.on("frame", take);
  else channel().addEventListener("message", (event: MessageEvent<unknown>) => take(event.data));
}

/** The app's "clock" channel reaches every other window. The control window is the only one that reads reports. */
export function sendReport(report: OutputReport): void {
  if (window.studio) window.studio.send("clock", report);
  else channel("starspace-output").postMessage(report);
}

export function onReport(listener: (report: OutputReport) => void): void {
  const take = (data: unknown) => { if (isReport(data)) listener(data); };
  if (window.studio) window.studio.on("clock", take);
  else channel("starspace-output").addEventListener("message", (event: MessageEvent<unknown>) => take(event.data));
}

/** Longer than a slow computer's gap between frames, and short enough that nobody sees a frozen player for long. */
export const SILENCE_MS = 2000;

/** What an output draws besides the show. When the control window goes quiet, players and a black or white picture must not stay up. */
export function liveMessage(latest: FrameMessage | null, receivedMs: number, nowMs: number): Pick<FrameMessage, "people" | "play"> & { flash: Flash } {
  if (!latest || nowMs - receivedMs > SILENCE_MS) return { people: [], play: null, flash: null };
  return { people: latest.people, play: latest.play, flash: latest.flash ?? null };
}
