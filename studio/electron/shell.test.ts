import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { checkMedia } from "../../scripts/studio/fetch-media";
import { type Packument, pickVersion } from "../../scripts/studio/pin-deps";
import { checkSettings } from "./check-settings";
import { runCli, setAt } from "./cli";
import { forWindow, fromWindow, pageFile, parseRange, pathToUrl, urlToPath } from "./media-url";
import { parseOptions } from "./options";
import { sampleSettings } from "./sample-settings";

const errorsFor = (path: string, value: string): string[] => {
  const result = checkSettings(setAt(sampleSettings(), path, value));
  return result.ok ? [] : result.errors;
};

test("the sample settings are valid", () => {
  expect(checkSettings(sampleSettings())).toEqual({ ok: true, settings: sampleSettings() });
});

test("mistakes are named by path", () => {
  const cases: [string, string][] = [
    ["projectors.0.custom.lumens", "bright"],
    ["projectors.0.custom.lumen", "12000"],
    ["projectors.1.id", "left"],
    ["projectors.0.slice.0", "0.9"],
    ["conditions.date", "2027-02-30"],
    ["conditions.time", "24:00"],
    ["show.source", "https://example.com/show.mp4"],
    ["view.mode", "party"],
  ];
  for (const [path, value] of cases) expect(errorsFor(path, value).length).toBeGreaterThan(0);
  expect(errorsFor("projectors.0.custom.lumen", "12000")).toEqual([
    "projectors.0.custom.lumen is not a known setting",
  ]);
});

test("set reads values the way a person means them", () => {
  const change = (path: string, value: string) => setAt(sampleSettings(), path, value) as ReturnType<typeof sampleSettings>;
  expect(change("projectors.0.custom.lumens", "12000").projectors[0]?.custom?.lumens).toBe(12_000);
  expect(change("conditions.time", "20:45").conditions.time).toBe("20:45");
  expect(change("projectors.0.displayLabel", "2").projectors[0]?.displayLabel).toBe("2");
  expect(change("view.testPattern", "false").view.testPattern).toBe(false);
  expect(() => change("projectors.5.enabled", "true")).toThrow();
  expect(() => change("__proto__.polluted", "true")).toThrow();
  expect(() => change("conditions.__proto__", "{}")).toThrow();
});

test("the command line prints, sets and refuses", async () => {
  const base = join(import.meta.dir, "..", "node_modules", ".cache", "studio-tests");
  await mkdir(base, { recursive: true });
  const folder = await mkdtemp(join(base, "cli-"));
  try {
    const file = join(folder, "settings.json");
    await writeFile(file, JSON.stringify(sampleSettings()));
    const output: string[] = [];
    const io = { out: (text: string) => output.push(text), error: (text: string) => output.push(text) };
    const cli = (...args: string[]) => runCli(["--settings", file, ...args], io);

    expect(await cli("set", "projectors.0.custom.lumens", "12000")).toBe(0);
    expect(await cli("print", "projectors.0.custom.lumens")).toBe(0);
    expect(output.at(-1)).toBe("12000");
    expect(await cli("validate")).toBe(0);
    expect(await cli("projectors")).toBe(0);

    const before = await readFile(file, "utf8");
    expect(await cli("set", "conditions.wallReflectance", "4")).toBe(1);
    expect(await readFile(file, "utf8")).toBe(before);
    expect(await cli("displays")).toBe(1);
    expect(await cli("dance")).toBe(2);
    expect(await runCli(["--settings", join(folder, "none.json"), "print"], io)).toBe(1);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("app options", () => {
  expect(parseOptions([".", "--settings", "a.json"])).toEqual({ settings: resolve("a.json"), selfTest: null, cli: null });
  expect(parseOptions(["--self-test=out"]).selfTest).toBe(resolve("out"));
  expect(parseOptions(["--cli", "print", "--settings", "a.json"]).cli).toEqual(["print", "--settings", "a.json"]);
  expect(() => parseOptions(["--settings"])).toThrow();
});

test("a video path survives the trip to a window and back", () => {
  for (const path of ["/home/show/my film #1?.mp4", "C:\\Shows\\été 100%.mp4"]) {
    expect(urlToPath(pathToUrl(path))).toBe(path);
    const settings = sampleSettings();
    settings.show.source = path;
    expect(fromWindow(forWindow(settings))).toEqual(settings);
  }
  expect(forWindow(sampleSettings()).show.source).toBe("built-in");
});

test("page addresses stay inside the app folder", () => {
  const root = resolve("dist");
  expect(pageFile("app://studio/output.html?projector=a", root)).toBe(join(root, "output.html"));
  expect(pageFile("app://studio/..%2f..%2fsecret", root)).toBe(join(root, "secret"));
  expect(pageFile("app://studio/", root)).toBeNull();
  expect(pageFile("app://studio/%00", root)).toBeNull();
  expect(pageFile("app://studio/%E0%A4%A", root)).toBeNull();
});

test("byte ranges for seeking in a video", () => {
  expect(parseRange(null, 100)).toBeNull();
  expect(parseRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
  expect(parseRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
  expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
  expect(parseRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
  expect(parseRange("bytes=100-", 100)).toBe("bad");
});

test("the video download needs a release address and a checksum", () => {
  const good = {
    file: "show.mp4",
    url: "https://github.com/owner/repo/releases/download/v1/show.mp4",
    sha256: "a".repeat(64),
    bytes: null,
  };
  expect(checkMedia(good)).toEqual(good);
  expect(() => checkMedia({ ...good, url: null })).toThrow("no url");
  expect(() => checkMedia({ ...good, url: "https://example.com/show.mp4" })).toThrow();
  expect(() => checkMedia({ ...good, file: "../show.mp4" })).toThrow();
});

test("dependency versions are stable and at least 7 days old", () => {
  const now = Date.parse("2026-12-22T00:00:00Z");
  const info: Packument = {
    versions: { "1.9.0": {}, "1.10.0": {}, "1.11.0": { deprecated: "broken" }, "2.0.0": {}, "3.0.0-beta.1": {} },
    time: {
      "1.9.0": "2026-01-01T00:00:00Z",
      "1.10.0": "2026-02-01T00:00:00Z",
      "1.11.0": "2026-03-01T00:00:00Z",
      "2.0.0": "2026-12-20T00:00:00Z",
      "3.0.0-beta.1": "2026-01-01T00:00:00Z",
    },
  };
  expect(pickVersion(info, now)).toBe("1.10.0");
  expect(pickVersion(info, now, "1.9")).toBe("1.9.0");
  expect(pickVersion(info, now, "4.0")).toBeNull();
});
