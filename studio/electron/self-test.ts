import { app, type BrowserWindow, type NativeImage } from "electron";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Settings } from "../src/shared/types";
import { listDisplays, type Outputs } from "./outputs";
import { sampleSettings } from "./sample-settings";
import type { SettingsStore } from "./settings-store";

const PAINT_MS = 45_000;
const WHOLE_TEST_MS = 150_000;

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

async function capture(window: BrowserWindow, name: string, folder: string): Promise<Shot> {
  const started = performance.now();
  let image = await window.webContents.capturePage();
  while (!hasPicture(image) && performance.now() - started < PAINT_MS) {
    await wait(250);
    image = await window.webContents.capturePage();
  }
  // The first painted frame is often half loaded.
  await wait(1500);
  image = await window.webContents.capturePage();
  const file = `${name}.png`;
  await writeFile(join(folder, file), image.toPNG());
  return { name, file, ...image.getSize(), painted: hasPicture(image) };
}

function collectProblems(window: BrowserWindow, name: string, problems: string[]): void {
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") problems.push(`${name}: ${event.message}`);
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
