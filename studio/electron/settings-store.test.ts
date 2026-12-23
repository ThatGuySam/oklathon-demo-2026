import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Settings } from "../src/shared/types";
import { sampleSettings } from "./sample-settings";
import { SettingsStore } from "./settings-store";

let folder: string;
let path: string;
let store: SettingsStore;
let changes: Settings[];
let saves: { settings: Settings; from: number }[];
let problems: (string | null)[];

const makeStore = () =>
  new SettingsStore(path, {
    onFileChange: (settings) => changes.push(settings),
    onSaved: (settings, from) => saves.push({ settings, from }),
    onProblem: (problem) => problems.push(problem),
  });
const withLux = (streetLux: number): Settings => {
  const settings = sampleSettings();
  settings.conditions.streetLux = streetLux;
  return settings;
};
const put = (value: unknown) => writeFile(path, typeof value === "string" ? value : JSON.stringify(value));
const lux = () => store.current?.conditions.streetLux;

/** Fails when the wait is longer than the one second we promise. */
async function within(test: () => boolean): Promise<void> {
  const started = performance.now();
  while (!test()) {
    if (performance.now() - started > 1000) throw new Error("It took more than a second");
    await Bun.sleep(10);
  }
}

beforeEach(async () => {
  // Inside the project, because scratch files must not go in the system's temporary folder.
  const base = join(import.meta.dir, "..", "node_modules", ".cache", "studio-tests");
  await mkdir(base, { recursive: true });
  folder = await mkdtemp(join(base, "store-"));
  path = join(folder, "settings.json");
  changes = [];
  saves = [];
  problems = [];
  store = makeStore();
});
afterEach(async () => {
  await store.stop();
  await rm(folder, { recursive: true, force: true });
});

test("a new folder has no settings, and a save makes the file", async () => {
  expect(await store.load()).toBeNull();
  await store.save(withLux(3), 9);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(withLux(3));
  expect(saves).toEqual([{ settings: withLux(3), from: 9 }]);
});

test("a good outside edit arrives within a second", async () => {
  await put(withLux(1));
  await store.load();
  store.watch();
  await put(withLux(2));
  await within(() => lux() === 2);
  expect(changes).toEqual([withLux(2)]);
  expect(problems).toEqual([]);
});

test("a bad edit is reported and changes nothing, and fixing it clears the report", async () => {
  await put(withLux(1));
  await store.load();
  store.watch();
  await put('{ "version": 1, ');
  await within(() => store.problem !== null);
  expect(store.problem).toContain("not valid JSON");
  expect(lux()).toBe(1);
  expect(changes).toEqual([]);

  await put(withLux(1));
  await within(() => store.problem === null);
  await put(withLux(4));
  await within(() => lux() === 4);
});

test("a wrong value is reported by its path", async () => {
  await put(withLux(1));
  await store.load();
  store.watch();
  await put(withLux(-5));
  await within(() => store.problem !== null);
  expect(store.problem).toContain("conditions.streetLux");
  expect(lux()).toBe(1);
});

test("a removed file keeps the settings, and the next save writes it again", async () => {
  await put(withLux(1));
  await store.load();
  store.watch();
  await rm(path);
  await within(() => store.problem !== null);
  expect(store.problem).toContain("removed");
  expect(lux()).toBe(1);
  await store.save(withLux(6));
  expect(store.problem).toBeNull();
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(withLux(6));
});

test("starting with a bad file uses the last good copy", async () => {
  await put(withLux(8));
  await store.load();
  await store.stop();
  await put("oops");
  store = makeStore();
  await store.load();
  expect(lux()).toBe(8);
  expect(store.problem).toContain("last good settings");
});

test("a save keeps a copy of the broken hand edit it replaces", async () => {
  await put(withLux(1));
  await store.load();
  await put("half an edit");
  await store.save(withLux(2));
  expect(await readFile(store.rejectedPath, "utf8")).toBe("half an edit");
  expect(lux()).toBe(2);
});

test("an outside edit is not lost when the app saves at the same moment", async () => {
  await put(withLux(1));
  await store.load();
  await put(withLux(2));
  await store.save(withLux(3));
  expect(lux()).toBe(2);
  expect(changes).toEqual([withLux(2)]);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(withLux(2));
});

test("fast saves from one window end on the newest", async () => {
  await store.load();
  await Promise.all(Array.from({ length: 50 }, (_, index) => store.save(withLux(index), 1)));
  expect(lux()).toBe(49);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(withLux(49));
  expect(saves.length).toBeLessThan(50);
});

test("the app cannot save bad settings", async () => {
  await store.load();
  await expect(store.save({ ...sampleSettings(), projectors: [] })).rejects.toThrow("projectors");
  expect(store.current).toBeNull();
});

const halfTyped = (streetLux = 1): Settings => {
  const settings = withLux(streetLux);
  settings.projectors[0]!.custom!.throwMin = 9;
  return settings;
};

test("an outside edit that the simulator refuses does not reach the show", async () => {
  await put(withLux(1));
  await store.load();
  store.watch();
  await put(halfTyped(5));
  await within(() => store.problem !== null);
  expect(store.problem).toContain("projectors.0");
  expect(store.typedHere).toBe(false);
  expect(lux()).toBe(1);
  expect(changes).toEqual([]);
});

test("a half-typed number in the panel is saved and reported, and later changes still reach the outputs", async () => {
  await put(withLux(1));
  await store.load();
  store.watch();
  await store.save(halfTyped(1), 1);
  expect(store.problem).toContain("shortest throw ratio (9) is larger");
  expect(store.typedHere).toBe(true);
  await store.save(halfTyped(2), 1);
  await store.save(halfTyped(3), 2);
  expect(saves.map(({ settings }) => settings.conditions.streetLux)).toEqual([1, 2, 3]);
  // The watcher must not take our own file for a bad edit.
  await Bun.sleep(700);
  expect(lux()).toBe(3);
  expect(store.typedHere).toBe(true);
  expect(await Bun.file(store.rejectedPath).exists()).toBe(false);
  expect(JSON.parse(await readFile(store.lastGoodPath, "utf8"))).toEqual(withLux(1));

  await store.save(withLux(4), 1);
  expect(store.problem).toBeNull();
  expect(store.typedHere).toBe(false);
});

test("closing the app on a half-typed number does not lose the other changes", async () => {
  await put(withLux(1));
  await store.load();
  await store.save(halfTyped(7), 1);
  await store.stop();
  store = makeStore();
  await store.load();
  expect(lux()).toBe(7);
  expect(store.problem).toContain("shortest throw ratio");
});
