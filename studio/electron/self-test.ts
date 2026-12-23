import { app, type BrowserWindow, type NativeImage, screen } from "electron";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Settings } from "../src/shared/types";
import { listDisplays, type Outputs } from "./outputs";
import { sampleSettings } from "./sample-settings";
import type { SettingsStore } from "./settings-store";

const PAINT_MS = 45_000;
const WHOLE_TEST_MS = 420_000;
/** Loading the pose model without a graphics card is slow. */
const TRACKING_MS = 120_000;
/** Paths inside the resources folder, or beside the app on Windows and Linux. */
const NOTICES = [
  "LICENSE.electron.txt",
  "LICENSES.chromium.html",
  ...["README", "Electron", "Three.js", "MediaPipe", "MediaPipe-third-party", "Pose-model"].map((name) => `licences/${name}.txt`),
];

interface Shot {
  name: string;
  file: string;
  width: number;
  height: number;
  painted: boolean;
}

interface Result {
  passed: boolean;
  version: string;
  platform: string;
  arch: string;
  electron: string;
  displays: ReturnType<typeof listDisplays>;
  outputs: ReturnType<Outputs["describe"]>;
  screenshots: Shot[];
  /** Milliseconds from an outside edit to the app using it. */
  goodEditMs: number | null;
  badEditKeptSettings: boolean;
  deletedFileKeptSettings: boolean;
  relayWorks: boolean;
  escapeCloses: boolean;
  /** The built-in video played and jumped to another time. */
  videoPlays: boolean;
  /** What the body tracker reported once the pose model had looked at camera pictures. */
  tracking: string | null;
  /** Notices found in the package. Null when the app runs from source. */
  licences: string[] | null;
  problems: string[];
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until(test: () => boolean, ms: number): Promise<number | null> {
  const started = performance.now();
  while (performance.now() - started < ms) {
    if (test()) return Math.round(performance.now() - started);
    await wait(10);
  }
  return null;
}

export async function writeSelfTestSettings(path: string): Promise<void> {
  await writeFile(path, `${JSON.stringify(sampleSettings(), null, 2)}\n`);
}

function hasPicture(image: NativeImage): boolean {
  if (image.isEmpty()) return false;
  const pixels = image.toBitmap();
  if (pixels.length < 4) return false;
  const first = pixels.readUInt32LE(0);
  for (let at = 0; at + 4 <= pixels.length; at += 4) if (pixels.readUInt32LE(at) !== first) return true;
  return false;
}

/** Null when there is no picture yet. A window that has never been drawn makes capturePage fail or wait for ever. */
async function takePicture(window: BrowserWindow): Promise<NativeImage | null> {
  const image = await Promise.race([window.webContents.capturePage().catch(() => null), wait(10_000).then(() => null)]);
  return image && hasPicture(image) ? image : null;
}

async function capture(window: BrowserWindow, name: string, folder: string): Promise<Shot> {
  const started = performance.now();
  let image = await takePicture(window);
  while (!image && performance.now() - started < PAINT_MS) {
    await wait(250);
    image = await takePicture(window);
  }
  // The first painted frame is often half loaded.
  await wait(1500);
  image = (await takePicture(window)) ?? image;
  const file = `${name}.png`;
  if (!image) return { name, file, width: 0, height: 0, painted: false };
  await writeFile(join(folder, file), image.toPNG());
  return { name, file, ...image.getSize(), painted: true };
}

function collectProblems(window: BrowserWindow, name: string, problems: string[]): void {
  window.webContents.on("console-message", (event) => {
    // MediaPipe's WebAssembly writes its notes and warnings to the error log. "INFO:" and "W0000" mark them.
    if (event.level === "error" && !/^(INFO: |[IW]\d{4} )/.test(event.message)) problems.push(`${name}: ${event.message}`);
  });
  window.webContents.on("did-fail-load", (_event, code, text, address) => {
    problems.push(`${name}: could not load ${address}: ${text} (${code})`);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    problems.push(`${name}: the page crashed: ${details.reason}`);
  });
  window.webContents.on("preload-error", (_event, _path, error) => {
    problems.push(`${name}: preload failed: ${error.message}`);
  });
}

const loaded = (window: BrowserWindow) =>
  until(() => !window.webContents.isLoading() && window.webContents.getURL() !== "", PAINT_MS);

async function testRelay(from: BrowserWindow, to: BrowserWindow): Promise<boolean> {
  await to.webContents.executeJavaScript(
    `window.studio.on("clock", (data) => { if (data && data.selfTest === true) window.__relayed = true; }); 0`,
  );
  await from.webContents.executeJavaScript(`window.studio.send("clock", { selfTest: true }); 0`);
  const started = performance.now();
  while (performance.now() - started < 3000) {
    if (await to.webContents.executeJavaScript("window.__relayed === true")) return true;
    await wait(20);
  }
  return false;
}

/** Plays the built-in video in the page itself, so the content security policy and range requests are part of the test. */
async function testVideo(window: BrowserWindow): Promise<string> {
  return (await window.webContents.executeJavaScript(`new Promise((done) => {
    const video = document.createElement("video");
    const finish = (text) => { video.removeAttribute("src"); video.load(); done(text); };
    setTimeout(() => finish("the video took too long, at " + video.currentTime.toFixed(1) + " of " + video.duration + " s, ready state " +
      video.readyState + ", network state " + video.networkState + ", " + (video.seeking ? "seeking" : video.paused ? "paused" : "playing")), 90000);
    video.muted = true;
    video.onerror = () => { if (video.error) finish("the video failed: " + video.error.message); };
    video.onloadedmetadata = () => { video.currentTime = video.duration / 2; video.play().catch(() => undefined); };
    video.ontimeupdate = () => { if (video.videoWidth > 0 && video.currentTime > video.duration / 2 + 0.2) finish("ok"); };
    video.src = "./media/starspace-show.mp4";
  })`)) as string;
}

/** Waits until the panel says how many pictures a second the pose model handles. */
async function testTracking(control: BrowserWindow): Promise<{ ok: boolean; text: string }> {
  const started = performance.now();
  let text = "";
  while (performance.now() - started < TRACKING_MS) {
    const seen = (await control.webContents.executeJavaScript(`(() => {
      const line = document.querySelector('#side p.note[role="status"]');
      return { text: line?.textContent ?? "", bad: line?.classList.contains("bad") ?? false };
    })()`)) as { text: string; bad: boolean };
    text = seen.text;
    if (seen.bad) return { ok: false, text };
    if (text.includes("pictures a second")) return { ok: true, text };
    await wait(250);
  }
  return { ok: false, text: text || "no report" };
}

async function findNotices(): Promise<string[]> {
  const beside = process.platform === "darwin" ? process.resourcesPath : join(process.resourcesPath, "..");
  const found: string[] = [];
  for (const name of NOTICES) {
    const folder = name.startsWith("licences/") ? process.resourcesPath : beside;
    const size = await stat(join(folder, name)).then((file) => file.size, () => 0);
    if (size > 0) found.push(name);
  }
  return found;
}

async function check(
  { folder, control, outputs, store }: { folder: string; control: BrowserWindow; outputs: Outputs; store: SettingsStore },
  result: Result,
): Promise<void> {
  const { problems } = result;
  collectProblems(control, "control", problems);
  if ((await loaded(control)) === null) problems.push("control: the page did not finish loading");
  const hasBridge: unknown = await control.webContents.executeJavaScript("typeof window.studio === 'object'");
  if (!hasBridge) problems.push("control: window.studio is missing");
  result.screenshots.push(await capture(control, "control", folder));

  const { current } = store;
  if (!current) throw new Error(`No usable settings: ${store.problem ?? "the file is missing"}`);
  const placements = outputs.openAll(current);
  const enabled = current.projectors.filter((projector) => projector.enabled).length;
  if (placements.length !== enabled) problems.push(`${placements.length} outputs opened for ${enabled} projectors`);
  for (const { projectorId } of placements) {
    const window = outputs.windowFor(projectorId);
    if (window) collectProblems(window, `output ${projectorId}`, problems);
  }
  for (const { projectorId } of placements) {
    const window = outputs.windowFor(projectorId);
    if (!window) {
      problems.push(`output ${projectorId}: the window is gone`);
      continue;
    }
    if ((await loaded(window)) === null) problems.push(`output ${projectorId}: the page did not finish loading`);
    result.screenshots.push(await capture(window, `output-${projectorId}`, folder));
  }
  result.outputs = outputs.describe();
  for (const shot of result.screenshots) if (!shot.painted) problems.push(`${shot.name}: nothing was painted`);

  const first = outputs.windows()[0];
  if (first) {
    result.relayWorks = await testRelay(control, first);
    if (!result.relayWorks) problems.push("A message from the control window did not reach the output");
  }

  // Edits the file the way a person or an agent would, then puts it back.
  const original = await readFile(store.path, "utf8");
  const edited = JSON.parse(original) as Settings;
  edited.conditions.streetLux = edited.conditions.streetLux === 7 ? 8 : 7;
  try {
    await writeFile(store.path, JSON.stringify(edited));
    result.goodEditMs = await until(() => store.current?.conditions.streetLux === edited.conditions.streetLux, 3000);
    if (result.goodEditMs === null || result.goodEditMs > 1000) problems.push("A good edit took more than a second");

    const kept = () => store.current?.conditions.streetLux === edited.conditions.streetLux;
    await writeFile(store.path, '{ "version": 1, ');
    result.badEditKeptSettings = (await until(() => store.problem !== null, 3000)) !== null && kept();
    if (!result.badEditKeptSettings) problems.push("A bad edit was not caught, or it changed the running settings");

    await writeFile(store.path, JSON.stringify(edited));
    await until(() => store.problem === null, 3000);
    await rm(store.path);
    result.deletedFileKeptSettings = (await until(() => store.problem !== null, 3000)) !== null && kept();
    if (!result.deletedFileKeptSettings) problems.push("Removing the file was not noticed, or it changed the settings");
  } finally {
    await writeFile(store.path, original);
  }
  if (outputs.windows().length !== placements.length) problems.push("An output closed during the settings edits");
  for (const { projectorId, displayId } of placements) {
    const bounds = outputs.windowFor(projectorId)?.getBounds();
    const display = screen.getAllDisplays().find(({ id }) => id === displayId)?.bounds;
    const same = bounds && display && (["x", "y", "width", "height"] as const).every((side) => bounds[side] === display[side]);
    if (!same) problems.push(`output ${projectorId}: covers ${JSON.stringify(bounds)}, but its display is ${JSON.stringify(display)}`);
  }

  // Before the show starts, because drawing it without a graphics card leaves no time for anything else.
  const video = await testVideo(first ?? control);
  result.videoPlays = video === "ok";
  if (!result.videoPlays) problems.push(video);

  // Now the real show, with the camera on.
  const show = structuredClone(edited);
  show.view.testPattern = false;
  show.tracking.enabled = true;
  await until(() => store.problem === null, 3000);
  await writeFile(store.path, JSON.stringify(show));
  if ((await until(() => store.current?.tracking.enabled === true, 3000)) === null) problems.push("The show settings were not read");
  const tracking = await testTracking(control);
  result.tracking = tracking.text;
  if (!tracking.ok) problems.push(`Body tracking did not start: ${tracking.text}`);
  result.screenshots.push(await capture(control, "show-control", folder));
  for (const { projectorId } of placements) {
    const window = outputs.windowFor(projectorId);
    if (window) result.screenshots.push(await capture(window, `show-output-${projectorId}`, folder));
  }
  for (const shot of result.screenshots.slice(-1 - placements.length)) if (!shot.painted) problems.push(`${shot.name}: nothing was painted`);
  // Stop the camera and the model before the app closes.
  await writeFile(store.path, original);
  await until(() => store.current?.tracking.enabled === false, 3000);

  if (first && !first.isDestroyed()) {
    first.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    result.escapeCloses = (await until(() => !outputs.isOpen, 3000)) !== null;
    if (!result.escapeCloses) problems.push("Escape on an output did not close the outputs");
  }

  if (app.isPackaged) {
    result.licences = await findNotices();
    for (const name of NOTICES) if (!result.licences.includes(name)) problems.push(`The package has no ${name}`);
  }
}

export async function runSelfTest(input: {
  folder: string;
  control: BrowserWindow;
  outputs: Outputs;
  store: SettingsStore;
}): Promise<boolean> {
  const result: Result = {
    passed: false,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron ?? "",
    displays: listDisplays(),
    outputs: [],
    screenshots: [],
    goodEditMs: null,
    badEditKeptSettings: false,
    deletedFileKeptSettings: false,
    relayWorks: false,
    escapeCloses: false,
    videoPlays: false,
    tracking: null,
    licences: null,
    problems: [],
  };
  await mkdir(input.folder, { recursive: true });
  try {
    await Promise.race([
      check(input, result),
      wait(WHOLE_TEST_MS).then(() => {
        throw new Error("The self-test ran out of time");
      }),
    ]);
  } catch (error) {
    result.problems.push((error as Error).message);
  }
  result.passed = result.problems.length === 0;
  await writeFile(join(input.folder, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  return result.passed;
}
