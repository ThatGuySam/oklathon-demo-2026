import { app, type BrowserWindow, type NativeImage, screen } from "electron";
import { createSocket } from "node:dgram";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import type { Settings } from "../src/shared/types";
import { listDisplays, type Outputs } from "./outputs";
import { sampleSettings } from "./sample-settings";
import type { SettingsStore } from "./settings-store";
import { x11Restart } from "./window-system";

const PAINT_MS = 45_000;
const WHOLE_TEST_MS = 840_000;
/** Loading the pose model without a graphics card is slow. */
const TRACKING_MS = 360_000;
/** The app looks for a camera again every five seconds, and a slow computer can need more than one try. */
const CAMERA_RETRY_MS = 60_000;
/** How long tracking may take to notice that the graphics process is gone. A slow computer looks at one picture for ten seconds. */
const NOTICE_MS = 30_000;
/** Long enough for WebRTC to try its servers several times. */
const NETWORK_MS = 3000;
/** The page gets its own time to recover, then the app loads it again. */
const RECOVER_MS = 90_000;
/** Enough for Chromium to give up on the graphics driver, if the app let it. */
const GRAPHICS_KILLS = 5;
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

/** "not tested" means that nothing went wrong, but this computer has no graphics, so nobody knows if the app can draw. */
export type Outcome = "passed" | "failed" | "not tested";

interface Result {
  outcome: Outcome;
  passed: boolean;
  version: string;
  platform: string;
  arch: string;
  electron: string;
  displays: ReturnType<typeof listDisplays>;
  outputs: ReturnType<Outputs["describe"]>;
  /** What draws the pictures. Null when this computer has no WebGL 2. */
  graphics: string | null;
  /** On Linux, the --ozone-platform in use. */
  windowSystem: string | null;
  screenshots: Shot[];
  /** Milliseconds until every output had its picture again after the graphics process was killed for the last time. */
  graphicsRecoveryMs: number | null;
  /** Milliseconds until the control page worked again after it was made to crash. */
  controlRecoveryMs: number | null;
  /** Milliseconds from an outside edit to the app using it. */
  goodEditMs: number | null;
  badEditKeptSettings: boolean;
  deletedFileKeptSettings: boolean;
  relayWorks: boolean;
  escapeCloses: boolean;
  /** Escape in the control window while an output covers it. Null when nothing covers it. */
  escapeUnderOutput: boolean | null;
  /** The built-in video played and jumped to another time. */
  videoPlays: boolean;
  /** What the body tracker reported once the pose model had looked at camera pictures. */
  tracking: string | null;
  /** The same, after the graphics process was killed while tracking was on. */
  trackingAfterGraphicsLoss: string | null;
  /** Every process that stopped, when, why and with which code. That includes the ones this test stops on purpose. */
  stopped: string[];
  /** Notices found in the package. Null when the app runs from source. */
  licences: string[] | null;
  problems: string[];
  /** Checks that this computer could not do. */
  notTested: string[];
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

/** The share of pixels that are clearly brighter than black. */
function litShare(image: NativeImage): number {
  const pixels = image.toBitmap();
  let lit = 0;
  for (let at = 0; at + 4 <= pixels.length; at += 4) {
    if ((pixels[at] ?? 0) + (pixels[at + 1] ?? 0) + (pixels[at + 2] ?? 0) > 30) lit++;
  }
  return pixels.length < 4 ? 0 : lit / (pixels.length / 4);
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

/** What the test is doing, so that a crash report says when it happened. */
let step = "starting";
/** Set while the test breaks something on purpose, and when there are no graphics to complain about. */
const expected = { controlCrash: false, graphics: false };
const ABOUT_GRAPHICS = /webgl|graphics|3D pictures/i;

function collectProblems(window: BrowserWindow, name: string, problems: string[]): void {
  window.webContents.on("console-message", (event) => {
    // MediaPipe's WebAssembly writes its notes and warnings to the error log. "INFO:" and "W0000" mark them.
    if (expected.graphics && ABOUT_GRAPHICS.test(event.message)) return;
    if (event.level === "error" && !/^(INFO: |[IW]\d{4} )/.test(event.message)) problems.push(`${name}: ${event.message}`);
  });
  window.webContents.on("did-fail-load", (_event, code, text, address) => {
    problems.push(`${name}: could not load ${address}: ${text} (${code})`);
  });
  window.webContents.on("preload-error", (_event, _path, error) => {
    problems.push(`${name}: preload failed: ${error.message}`);
  });
}

/** Windows codes are only known by their hexadecimal form, for example 0xC0000005. */
const readCode = (code: number) => (process.platform === "win32" ? `0x${(code >>> 0).toString(16).toUpperCase().padStart(8, "0")}` : String(code));

/** Watches every page and helper process, also in windows that open later. Each one is logged at once, in case the test never ends. */
function watchProcesses(control: BrowserWindow, outputs: Outputs, result: Result): void {
  const started = performance.now();
  const note = (what: string) => {
    const line = `${what}, while ${step}, ${((performance.now() - started) / 1000).toFixed(1)} s into the test`;
    result.stopped.push(line);
    console.error(`Stopped: ${line}`);
  };
  app.on("render-process-gone", (_event, contents, { reason, exitCode }) => {
    const output = outputs.describe().find(({ projectorId }) => outputs.windowFor(projectorId)?.webContents === contents);
    const name = contents === control.webContents ? "control" : output ? `output ${output.projectorId}` : "a closed window";
    const how = `${reason} (${readCode(exitCode)})`;
    note(`${name}: ${how}`);
    if (!(name === "control" && expected.controlCrash)) result.problems.push(`${name}: the page crashed while ${step}: ${how}`);
  });
  app.on("child-process-gone", (_event, { type, name, reason, exitCode }) => {
    if (reason !== "clean-exit") note(`${name ?? type} process: ${reason} (${readCode(exitCode)})`);
  });
}

const loaded = (window: BrowserWindow) =>
  until(() => !window.webContents.isLoading() && window.webContents.getURL() !== "", PAINT_MS);

let relays = 0;
async function testRelay(from: BrowserWindow, to: BrowserWindow): Promise<boolean> {
  const mark = ++relays;
  await to.webContents.executeJavaScript(
    `window.studio.on("clock", (data) => { if (data && data.selfTest === ${mark}) window.__relayed = ${mark}; }); 0`,
  );
  await from.webContents.executeJavaScript(`window.studio.send("clock", { selfTest: ${mark} }); 0`);
  const started = performance.now();
  while (performance.now() - started < 3000) {
    if (await to.webContents.executeJavaScript(`window.__relayed === ${mark}`)) return true;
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

/** What the panel says about body tracking. */
async function readTracking(control: BrowserWindow): Promise<{ text: string; bad: boolean; runs: boolean }> {
  const seen = (await control.webContents.executeJavaScript(`(() => {
    const line = document.querySelector('#side p.note[role="status"]');
    return { text: line?.textContent ?? "", bad: line?.classList.contains("bad") ?? false };
  })()`)) as { text: string; bad: boolean };
  return { ...seen, runs: seen.text.includes("pictures a second") };
}

/** Waits until the panel says how many pictures a second the pose model handles. An error must clear by itself. */
async function testTracking(control: BrowserWindow): Promise<{ ok: boolean; text: string }> {
  const started = performance.now();
  let text = "";
  /** Kept while the app loads the model again, because it says why that was needed. */
  let lastError = "";
  let failing: number | null = null;
  while (performance.now() - started < TRACKING_MS) {
    const seen = await readTracking(control);
    text = seen.text;
    if (seen.runs) return { ok: true, text };
    if (!seen.bad) failing = null;
    else {
      lastError = text;
      if (performance.now() - (failing ??= performance.now()) > CAMERA_RETRY_MS) return { ok: false, text };
    }
    await wait(250);
  }
  return { ok: false, text: lastError || text || "no report" };
}

/** Kills the graphics process while tracking is on. Tracking must start again without anyone touching it. */
async function testTrackingAfterGraphicsLoss(control: BrowserWindow, result: Result): Promise<void> {
  const running = graphicsProcess();
  if (running === null) return;
  expected.graphics = true;
  process.kill(running, "SIGKILL");
  const started = performance.now();
  // The panel keeps its last words until the next picture fails. If none fails, tracking came through unharmed.
  while (performance.now() - started < NOTICE_MS && (await readTracking(control)).runs) await wait(100);
  const { ok, text } = await testTracking(control);
  result.trackingAfterGraphicsLoss = text;
  if (!ok) result.problems.push(`Body tracking did not start again after the graphics process stopped: ${text}`);
}

/** WebRTC does not pass the app's request filter, so this counts what it gets through to two servers on this computer. */
async function testNetwork(window: BrowserWindow, name: string, problems: string[]): Promise<void> {
  let reached = 0;
  const udp = createSocket("udp4").on("message", () => reached++);
  const tcp = createServer((socket) => {
    reached++;
    socket.on("error", () => undefined).destroy();
  });
  try {
    await new Promise<void>((done, failed) => udp.once("error", failed).bind(0, "127.0.0.1", done));
    await new Promise<void>((done, failed) => tcp.once("error", failed).listen(0, "127.0.0.1", done));
    const turn = `turn:127.0.0.1:${(tcp.address() as AddressInfo).port}?transport=tcp`;
    await window.webContents.executeJavaScript(`(async () => {
      const peer = new RTCPeerConnection({ iceServers: [
        { urls: "stun:127.0.0.1:${udp.address().port}" },
        { urls: "${turn}", username: "test", credential: "test" },
      ] });
      peer.createDataChannel("test");
      await peer.setLocalDescription(await peer.createOffer());
      await new Promise((done) => setTimeout(done, ${NETWORK_MS}));
      peer.close();
    })()`);
  } finally {
    udp.close();
    tcp.close();
  }
  if (reached > 0) problems.push(`${name}: WebRTC reached the network ${reached} times`);
}

/** The name of what draws WebGL 2 here, or null when nothing does. A graphics process can need a few tries to start. */
async function findGraphics(control: BrowserWindow): Promise<string | null> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const name = (await control.webContents.executeJavaScript(`(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl || gl.isContextLost()) return null;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    })()`)) as string | null;
    if (name !== null) return name;
    await wait(1000);
  }
  return null;
}

const graphicsProcess = () => app.getAppMetrics().find(({ type }) => type === "GPU")?.pid ?? null;

/** Kills the graphics process a few times in a row, which is what a driver crash looks like, and waits for every output to draw again. */
async function testGraphicsLoss(outputs: Outputs, folder: string, result: Result): Promise<void> {
  if (graphicsProcess() === null) {
    result.notTested.push("Losing the graphics process: this computer runs without one");
    return;
  }
  const waiting: { name: string; window: BrowserWindow; before: number }[] = [];
  for (const { projectorId } of outputs.describe()) {
    const window = outputs.windowFor(projectorId);
    const image = window && (await takePicture(window));
    if (window) waiting.push({ name: projectorId, window, before: image ? litShare(image) : 0 });
  }
  expected.graphics = true;
  await outputs.look();
  let killed = 0;
  let started = performance.now();
  for (let last: number | null = null; killed < GRAPHICS_KILLS; killed++) {
    // The next one starts by itself.
    if ((await until(() => graphicsProcess() !== null && graphicsProcess() !== last, 15_000)) === null) break;
    last = graphicsProcess();
    if (last === null) break;
    started = performance.now();
    process.kill(last, "SIGKILL");
    await wait(1000);
  }
  if (killed < GRAPHICS_KILLS) result.problems.push(`The graphics process did not start again after it was killed ${killed} times`);
  // Long enough that no picture from before the crash is left.
  await wait(1500);
  for (const { name, window, before } of waiting) {
    let after = 0;
    while (performance.now() - started < RECOVER_MS && !window.isDestroyed()) {
      const image = await takePicture(window);
      after = image ? litShare(image) : 0;
      // The test pattern is still, so the picture has to be as bright as it was.
      if (image && before > 0 && after > before * 0.9) {
        await writeFile(join(folder, `after-graphics-loss-${name}.png`), image.toPNG());
        break;
      }
      await wait(250);
    }
    if (before === 0 || after <= before * 0.9) {
      result.problems.push(
        `output ${name}: the picture did not come back after the graphics process stopped. ` +
          `${Math.round(before * 100)}% of it was lit before and ${Math.round(after * 100)}% after`,
      );
    }
  }
  result.graphicsRecoveryMs = Math.round(performance.now() - started);
  await outputs.look();
  for (const problem of outputs.problems()) result.problems.push(`After the graphics process stopped: ${problem}`);
  expected.graphics = false;
}

/** Crashes the control page. The outputs must stay open, and the page must come back and reach them again. */
async function testControlCrash(control: BrowserWindow, outputs: Outputs, result: Result): Promise<void> {
  const open = outputs.windows();
  expected.controlCrash = true;
  const started = performance.now();
  const crashed = new Promise((resolve) => control.webContents.once("render-process-gone", resolve));
  const back = new Promise<boolean>((resolve) => control.webContents.once("did-finish-load", () => resolve(true)));
  // Not forcefullyCrashRenderer(), because Linux may first spend a minute saving a memory dump of the page.
  process.kill(control.webContents.getOSProcessId(), "SIGKILL");
  await Promise.race([crashed, wait(10_000)]);
  if (!(await Promise.race([back, wait(PAINT_MS).then(() => false)]))) {
    result.problems.push("control: the page did not come back after a crash");
  } else if (open[0] && !(await testRelay(control, open[0]))) {
    result.problems.push("control: after a crash, its messages did not reach the output");
  } else result.controlRecoveryMs = Math.round(performance.now() - started);
  if (outputs.windows().length !== open.length) result.problems.push("An output closed when the control page crashed");
  expected.controlCrash = false;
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
  result.graphics = await findGraphics(control);
  const canDraw = result.graphics !== null;
  if (!canDraw) {
    // The pages complain about this in their own words, which would read as faults of the app.
    problems.splice(0, problems.length, ...problems.filter((problem) => !ABOUT_GRAPHICS.test(problem)));
    expected.graphics = true;
    result.notTested.push("Every picture, body tracking and recovery: this computer has no WebGL 2");
  }
  if (x11Restart(process.argv)) problems.push("The app is using Wayland, where it cannot choose a display for each output");
  result.screenshots.push(await capture(control, "control", folder));

  step = "opening the outputs";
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
    if (canDraw) result.screenshots.push(await capture(window, `output-${projectorId}`, folder));
  }
  result.outputs = outputs.describe();
  for (const shot of result.screenshots) if (!shot.painted) problems.push(`${shot.name}: nothing was painted`);

  const first = outputs.windows()[0];
  if (first) {
    result.relayWorks = await testRelay(control, first);
    if (!result.relayWorks) problems.push("A message from the control window did not reach the output");
  }

  step = "editing the settings";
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
    // With no window manager, Chromium makes a window that fills the display one pixel smaller.
    const same =
      bounds && display && (["x", "y", "width", "height"] as const).every((side) => Math.abs(bounds[side] - display[side]) <= 1);
    if (!same) problems.push(`output ${projectorId}: covers ${JSON.stringify(bounds)}, but its display is ${JSON.stringify(display)}`);
  }

  step = "losing the graphics process";
  if (canDraw) await testGraphicsLoss(outputs, folder, result);
  step = "crashing the control page";
  await testControlCrash(control, outputs, result);
  // After the crash, because a page that was loaded again must be locked down too.
  step = "trying to reach the network";
  await testNetwork(control, "control", problems);
  if (first && !first.isDestroyed()) await testNetwork(first, "output", problems);

  /** The real show, with the camera on. */
  async function testShow(): Promise<void> {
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
    step = "losing the graphics process while tracking";
    if (tracking.ok) await testTrackingAfterGraphicsLoss(control, result);
    // Stop the camera and the model before the app closes.
    await writeFile(store.path, original);
    await until(() => store.current?.tracking.enabled === false, 3000);
    // The next test presses a key on an output, which a page that is still loading would miss.
    if ((await until(() => outputs.describe().every(({ picture }) => picture === "ok"), RECOVER_MS)) === null) {
      problems.push("An output did not draw again after the graphics process stopped during the show");
    }
    expected.graphics = false;
  }

  // Before the show starts, because drawing it without a graphics card leaves no time for anything else.
  // An output that cannot draw is loaded again now and then, which would stop the video.
  step = "playing the video";
  const video = await testVideo(canDraw && first ? first : control);
  result.videoPlays = video === "ok";
  if (!result.videoPlays) problems.push(video);

  step = "running the show";
  if (canDraw) await testShow();

  step = "closing the outputs";
  if (first && !first.isDestroyed()) {
    first.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    result.escapeCloses = (await until(() => !outputs.isOpen, 3000)) !== null;
    if (!result.escapeCloses) problems.push("Escape on an output did not close the outputs");
  }
  outputs.closeAll();
  outputs.openAll(current);
  if (outputs.coversControl()) {
    await until(() => outputs.windows().every((window) => window.isVisible()), PAINT_MS);
    control.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    result.escapeUnderOutput = (await until(() => !outputs.isOpen, 3000)) !== null;
    if (!result.escapeUnderOutput) problems.push("Escape in the control window did not close the outputs that cover it");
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
}): Promise<Outcome> {
  const result: Result = {
    outcome: "failed",
    passed: false,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron ?? "",
    displays: listDisplays(),
    outputs: [],
    graphics: null,
    windowSystem: process.platform === "linux" ? app.commandLine.getSwitchValue("ozone-platform") || "not set" : null,
    screenshots: [],
    graphicsRecoveryMs: null,
    controlRecoveryMs: null,
    goodEditMs: null,
    badEditKeptSettings: false,
    deletedFileKeptSettings: false,
    relayWorks: false,
    escapeCloses: false,
    escapeUnderOutput: null,
    videoPlays: false,
    tracking: null,
    trackingAfterGraphicsLoss: null,
    stopped: [],
    licences: null,
    problems: [],
    notTested: [],
  };
  await mkdir(input.folder, { recursive: true });
  watchProcesses(input.control, input.outputs, result);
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
  result.outcome = result.problems.length > 0 ? "failed" : result.graphics === null ? "not tested" : "passed";
  result.passed = result.outcome === "passed";
  await writeFile(join(input.folder, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  return result.outcome;
}
