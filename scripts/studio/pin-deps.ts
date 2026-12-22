#!/usr/bin/env bun
// Picks exact npm versions that are at least 7 days old for every TODO-PIN in studio/package.json.
// Prints the plan. Add --apply to write it. Then run `bun install` in studio/ to make the lockfile.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const MINIMUM_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const UNPINNED = "TODO-PIN";

export interface Packument {
  versions: Record<string, { deprecated?: string }>;
  time: Record<string, string>;
}

const parts = (version: string) => version.split(".").map(Number);

function compare(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  return left[0]! - right[0]! || left[1]! - right[1]! || left[2]! - right[2]!;
}

/** The highest stable version old enough to trust. `line` limits it to one major.minor, such as 0.180. */
export function pickVersion(info: Packument, now: number, line?: string): string | null {
  const allowed = Object.keys(info.versions).filter((version) => {
    const published = Date.parse(info.time[version] ?? "");
    return (
      /^\d+\.\d+\.\d+$/.test(version) &&
      !info.versions[version]?.deprecated &&
      now - published >= MINIMUM_AGE_MS &&
      (line === undefined || version.startsWith(`${line}.`))
    );
  });
  return allowed.sort(compare).at(-1) ?? null;
}

async function main(): Promise<void> {
  const file = fileURLToPath(new URL("../../studio/package.json", import.meta.url));
  const manifest = JSON.parse(await readFile(file, "utf8")) as { devDependencies: Record<string, string> };
  const wanted = Object.keys(manifest.devDependencies).filter((name) => manifest.devDependencies[name] === UNPINNED);
  // The Three.js types follow the Three.js release number, so Three.js has to be settled first.
  wanted.sort((a, b) => Number(a === "@types/three") - Number(b === "@types/three"));

  for (const name of wanted) {
    const response = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2F")}`);
    if (!response.ok) throw new Error(`The npm registry answered ${response.status} for ${name}`);
    const info = (await response.json()) as Packument;
    const line = name === "@types/three" ? parts(manifest.devDependencies.three!).slice(0, 2).join(".") : undefined;
    const version = pickVersion(info, Date.now(), line);
    if (!version) throw new Error(`No version of ${name} is old enough`);
    manifest.devDependencies[name] = version;
    console.log(`${name} ${version} published ${info.time[version]}`);
  }
  if (wanted.length === 0) console.log("Every version is already pinned.");
  else if (process.argv.includes("--apply")) {
    await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Wrote ${file}`);
  } else console.log("Nothing was written. Add --apply to write these versions.");
}

if (import.meta.main) await main();
