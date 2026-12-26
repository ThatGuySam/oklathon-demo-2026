import { afterAll, beforeEach, expect, test } from "bun:test";
import type { TrackingSetup } from "../shared/types";
import { createTracker, type Tracker, type TrackerStatus } from "./index";

/** Just enough of a browser to plug cameras in and out. */
class FakeTrack {
  readyState = "live";
  constructor(readonly label: string) {}
  stop(): void { this.readyState = "ended"; }
}
class FakeStream {
  private readonly track: FakeTrack;
  constructor(label: string) { this.track = new FakeTrack(label); }
  getTracks(): FakeTrack[] { return [this.track]; }
  getVideoTracks(): FakeTrack[] { return [this.track]; }
}
class FakeVideo {
  srcObject: FakeStream | null = null;
  videoWidth = 640; videoHeight = 360; readyState = 4; muted = false; playsInline = false;
  play(): Promise<void> { return Promise.resolve(); }
  requestVideoFrameCallback(done: () => void): number { setTimeout(done, 1); return 1; }
  cancelVideoFrameCallback(): void { /* nothing is waiting */ }
}

let plugged: string[] = [];
let busy = false;
let denied = false;
/** What the pose model throws while the graphics driver is down. */
let broken: Error | null = null;
let opened: string[] = [];
let streams: FakeStream[] = [];
const devices = Object.assign(new EventTarget(), {
  enumerateDevices: () => Promise.resolve(plugged.map((label) => ({ kind: "videoinput", label, deviceId: label }))),
  getUserMedia: ({ video }: { video: { deviceId?: { exact: string } } }) => {
    const label = video.deviceId?.exact ?? plugged[0];
    if (denied) return Promise.reject(new DOMException("denied", "NotAllowedError"));
    if (busy) return Promise.reject(new DOMException("busy", "NotReadableError"));
    if (!label || !plugged.includes(label)) return Promise.reject(new DOMException("none", "NotFoundError"));
    opened.push(label);
    const stream = new FakeStream(label);
    streams.push(stream);
    return Promise.resolve(stream);
  },
});
const before = new Map<string, PropertyDescriptor | undefined>();
const fake = (name: string, value: unknown) => {
  before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
};
fake("document", { createElement: () => new FakeVideo() });
fake("navigator", { mediaDevices: devices });
fake("HTMLVideoElement", FakeVideo);
fake("HTMLMediaElement", { HAVE_CURRENT_DATA: 2 });
fake("MediaStream", FakeStream);
fake("createImageBitmap", () => Promise.resolve({ close() { /* nothing to free */ } }));
let tracker: Tracker | null = null;
afterAll(() => {
  tracker?.stop();
  for (const [name, old] of before) {
    if (old) Object.defineProperty(globalThis, name, old);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const setup: TrackingSetup = {
  enabled: true, cameraLabel: "", mode: "elsewhere", wallCorners: [[0, 0], [1, 0], [1, 1], [0, 1]], mirror: false,
  character: "star", characterScale: 1, maxPeople: 1,
};
let said: TrackerStatus[] = [];
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const make = (changes: Partial<TrackingSetup> = {}) => (tracker = createTracker({
  setup: { ...setup, ...changes }, modelBaseUrl: "", onPeople: () => undefined, onStatus: (status) => { said.push(status); },
  openDetector: () => Promise.resolve({
    description: "Test",
    detect: () => (broken ? Promise.reject(broken) : Promise.resolve({ poses: [], inferenceMs: 1 })),
    close: () => { if (broken) throw new Error("The model is already gone."); },
  }),
}));
beforeEach(() => {
  tracker?.stop();
  plugged = ["Webcam"]; busy = false; denied = false; broken = null; opened = []; streams = []; said = [];
});

test("choosing a working camera after an error starts it", async () => {
  const mine = make({ cameraLabel: "Missing camera" });
  await mine.start();
  expect(said.at(-1)).toMatchObject({ state: "error", message: 'The camera "Missing camera" was not found. Check the cable or choose another camera.' });
  // The other camera's light must not come on while the wanted one is missing.
  expect(opened).toEqual([]);
  mine.update({ ...setup, cameraLabel: "Webcam" });
  await wait(30);
  expect(said.at(-1)?.state).toBe("searching");
});

test("a camera that is unplugged and plugged in again carries on by itself", async () => {
  const mine = make({ cameraLabel: "Webcam" });
  await mine.start();
  await wait(30);
  expect(said.at(-1)?.state).toBe("searching");
  plugged = [];
  streams[0]!.getTracks()[0]!.stop();
  await wait(30);
  expect(said.at(-1)).toMatchObject({ state: "error" });
  expect(said.at(-1)!.message).toContain("disconnected");
  plugged = ["Webcam"];
  devices.dispatchEvent(new Event("devicechange"));
  await wait(30);
  expect(said.at(-1)?.state).toBe("searching");
});

test("a camera held by another app is tried again after a few seconds, and stopping ends that", async () => {
  busy = true;
  const mine = make();
  await mine.start();
  expect(said.at(-1)).toMatchObject({ state: "error", message: "Another app is using the camera." });
  busy = false;
  await wait(5200);
  expect(said.at(-1)?.state).toBe("searching");
  busy = true;
  await mine.start();
  mine.stop();
  devices.dispatchEvent(new Event("devicechange"));
  await wait(30);
  expect(said.at(-1)?.state).toBe("off");
}, 10_000);

test("tracking starts again by itself after the graphics driver resets", async () => {
  const mine = make();
  await mine.start();
  await wait(30);
  expect(said.at(-1)?.state).toBe("searching");
  broken = new DOMException("The ImageBitmap could not be allocated.", "InvalidStateError");
  await wait(30);
  expect(said.at(-1)).toMatchObject({ state: "error", message: "The ImageBitmap could not be allocated." });
  broken = null;
  await wait(5200);
  expect(said.at(-1)?.state).toBe("searching");
}, 10_000);

test("a refused camera is not asked for again", async () => {
  denied = true;
  const mine = make();
  await mine.start();
  expect(said.at(-1)).toMatchObject({ state: "error", message: "Camera access was refused. Allow it in the system settings." });
  const before = said.length;
  denied = false;
  devices.dispatchEvent(new Event("devicechange"));
  await wait(5200);
  expect(said.length).toBe(before);
  expect(opened).toEqual([]);
}, 10_000);
