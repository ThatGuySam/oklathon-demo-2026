// Messages from the control window to the outputs. The app relays them. In a plain browser a BroadcastChannel does.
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

let tab: BroadcastChannel | null = null;
const channel = (): BroadcastChannel => (tab ??= new BroadcastChannel("starspace-frame"));

export function sendFrame(message: FrameMessage): void {
  if (window.studio) window.studio.send("frame", message);
  else channel().postMessage(message);
}

export function onFrame(listener: (message: FrameMessage) => void): void {
  const take = (data: unknown) => { if (isFrame(data)) listener(data); };
  if (window.studio) window.studio.on("frame", take);
  else channel().addEventListener("message", (event: MessageEvent<unknown>) => take(event.data));
}
