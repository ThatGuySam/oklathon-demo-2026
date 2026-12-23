import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import { sampleSettings } from "./sample-settings";

// Stands in for Electron, because displays cannot be plugged in and out during a test.
interface FakeDisplay {
  id: number;
  label: string;
  size: { width: number; height: number };
  scaleFactor: number;
  internal: boolean;
  bounds: { x: number; y: number; width: number; height: number };
}
const display = (id: number, label: string, x: number): FakeDisplay => ({
  id, label, size: { width: 1920, height: 1080 }, scaleFactor: 1, internal: false, bounds: { x, y: 0, width: 1920, height: 1080 },
});

let displays: FakeDisplay[] = [];
let answer = "ok";

class FakePage extends EventEmitter {
  reloads = 0;
  crashed = false;
  insertCSS = async () => "";
  isCrashed = () => this.crashed;
  isLoadingMainFrame = () => false;
  executeJavaScript = async () => answer;
  reload = () => { this.reloads++; };
  kills = 0;
  forcefullyCrashRenderer = () => { this.kills++; };
}
class FakeWindow extends EventEmitter {
  webContents = new FakePage();
  destroyed = false;
  shown: "focused" | "inactive" | null = null;
  constructor(public bounds: FakeDisplay["bounds"]) { super(); }
  loadURL = async () => { queueMicrotask(() => this.emit("ready-to-show")); };
  show = () => { this.shown = "focused"; };
  showInactive = () => { this.shown = "inactive"; };
  focus = () => undefined;
  setBounds = (bounds: FakeDisplay["bounds"]) => { this.bounds = bounds; };
  getBounds = () => this.bounds;
  setFullScreen = () => undefined;
  setAlwaysOnTop = () => undefined;
  isDestroyed = () => this.destroyed;
  destroy = () => { this.destroyed = true; this.emit("closed"); };
}
void mock.module("electron", () => ({
  BrowserWindow: FakeWindow,
  powerSaveBlocker: { start: () => 1, stop: () => undefined },
  screen: {
    getAllDisplays: () => displays,
    getPrimaryDisplay: () => displays[0],
    getDisplayMatching: ({ x }: { x: number }) => displays.find(({ bounds }) => bounds.x === x) ?? displays[0],
  },
}));
const { Outputs } = await import("./outputs");

const control = new FakeWindow({ x: 0, y: 0, width: 1920, height: 1080 });
let outputs: InstanceType<typeof Outputs>;
const laptop = display(1, "Laptop", 0);
const placeOf = (id: string) => outputs.windowFor(id)?.getBounds().x ?? null;
const windowOf = (id: string) => outputs.windowFor(id) as unknown as FakeWindow;
const plug = (...now: FakeDisplay[]) => {
  displays = now;
  outputs.displaysChanged();
};

beforeEach(() => {
  jest.useFakeTimers();
  answer = "ok";
  displays = [laptop, display(5, "EPSON PJ", 1920), display(6, "EPSON PJ", 3840)];
  outputs = new Outputs(() => control as never, {}, () => undefined);
  outputs.openAll(sampleSettings());
});
afterEach(() => {
  outputs.closeAll();
  jest.useRealTimers();
});

test("identical projectors keep their sides when both come back with new ids", () => {
  expect([placeOf("left"), placeOf("right")]).toEqual([1920, 3840]);
  plug(laptop);
  expect([placeOf("left"), placeOf("right")]).toEqual([null, null]);
  plug(laptop, display(12, "EPSON PJ", 3840), display(11, "EPSON PJ", 1920));
  expect([placeOf("left"), placeOf("right")]).toEqual([1920, 3840]);
});

test("the sides are put right when the projectors come back one at a time", () => {
  // The left one drops out first, and the computer slides the right one over.
  plug(laptop, display(6, "EPSON PJ", 1920));
  plug(laptop);
  // The right one is back first, so it stands in the left one's place for a moment.
  plug(laptop, display(12, "EPSON PJ", 1920));
  plug(laptop, display(12, "EPSON PJ", 3840), display(11, "EPSON PJ", 1920));
  expect([placeOf("left"), placeOf("right")]).toEqual([1920, 3840]);
  expect(outputs.describe().map(({ displayId }) => displayId)).toEqual([11, 12]);

  // Once settled, someone who swaps the displays on purpose is not overruled.
  jest.advanceTimersByTime(11_000);
  plug(laptop, display(12, "EPSON PJ", 1920), display(11, "EPSON PJ", 3840));
  expect(outputs.describe().map(({ displayId }) => displayId)).toEqual([11, 12]);
});

test("an output that covers the controls takes the keyboard, and others do not", async () => {
  await Promise.resolve();
  expect(windowOf("left").shown).toBe("inactive");
  expect(outputs.coversControl()).toBe(false);
  outputs.closeAll();
  displays = [laptop];
  outputs.openAll(sampleSettings());
  await Promise.resolve();
  expect(windowOf("left").shown).toBe("focused");
  expect(outputs.coversControl()).toBe(true);
  outputs.closeAll();
  expect(outputs.coversControl()).toBe(false);
});

test("a lost picture is reported, and the page is loaded again if it does not recover", async () => {
  let now = 1_000_000;
  const clock = performance.now;
  performance.now = () => now;
  try {
    await outputs.look();
    expect(outputs.problems()).toEqual([]);
    expect(outputs.describe()[0]?.picture).toBe("ok");

    answer = "lost";
    await outputs.look();
    expect(outputs.problems()).toHaveLength(2);
    expect(outputs.problems()[0]).toContain("left has lost its picture");
    expect(windowOf("left").webContents.reloads).toBe(0);

    now += 11_000;
    await outputs.look();
    expect(windowOf("left").webContents.reloads).toBe(1);
    // Loading again is not a picture yet.
    answer = "starting";
    await outputs.look();
    expect(outputs.describe()[0]?.picture).toBe("lost");

    answer = "ok";
    await outputs.look();
    expect(outputs.problems()).toEqual([]);
  } finally {
    performance.now = clock;
  }
});

test("a busy page that answers late has not lost its picture, but a stuck one is started again", async () => {
  let now = 1_000_000;
  const clock = performance.now;
  performance.now = () => now;
  try {
    await outputs.look();
    const page = windowOf("left").webContents;
    page.executeJavaScript = () => new Promise(() => undefined);
    void outputs.look();
    now += 20_000;
    void outputs.look();
    expect(outputs.problems()).toEqual([]);
    now += 11_000;
    void outputs.look();
    expect(outputs.problems()[0]).toContain("left has lost its picture");
    expect(page.kills).toBe(1);
  } finally {
    performance.now = clock;
  }
});

test("an output that the desktop put on another display is reported", async () => {
  await outputs.look();
  expect(outputs.problems()).toEqual([]);
  windowOf("left").setBounds(windowOf("right").getBounds());
  await outputs.look();
  expect(outputs.describe().map(({ misplaced }) => misplaced)).toEqual([true, false]);
  expect(outputs.problems()[0]).toContain("left on another display");
});

test("an unplugged projector is reported", () => {
  plug(laptop, display(5, "EPSON PJ", 1920));
  expect(outputs.problems()).toEqual(["The display for projector right is not connected."]);
});
