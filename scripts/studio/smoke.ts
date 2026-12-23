#!/usr/bin/env bun
// Unpacks or installs each package for this system, starts it with --self-test, and fails if any copy fails.
// Words after the two folders go to the app, for example --ozone-platform=headless on a Linux machine with no display.
// It installs the Windows version into the output folder, so use it on a throwaway build machine.
import { chmod, mkdir, readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

const [packagesArg, outputArg, ...appArgs] = process.argv.slice(2);
if (!packagesArg || !outputArg) {
  console.error("Usage: smoke.ts PACKAGES_FOLDER OUTPUT_FOLDER [APP_OPTIONS]");
  process.exit(2);
}
const packages = resolve(packagesArg);
const output = resolve(outputArg);

async function run(command: string[], env: Record<string, string> = {}): Promise<number> {
  console.log(`> ${command.join(" ")}`);
  const child = Bun.spawn(command, { stdout: "inherit", stderr: "inherit", env: { ...process.env, ...env } });
  const timer = setTimeout(() => child.kill(), 540_000);
  const code = await child.exited;
  clearTimeout(timer);
  return code;
}

async function must(command: string[]): Promise<void> {
  const code = await run(command);
  if (code !== 0) throw new Error(`${command[0]} ended with ${code}`);
}

/** Returns the command that starts the app from this package. */
async function prepare(file: string, folder: string): Promise<{ command: string[]; env?: Record<string, string> }> {
  if (file.endsWith(".AppImage")) {
    await chmod(file, 0o755);
    // Runs without FUSE, which build machines may not have.
    return { command: [file], env: { APPIMAGE_EXTRACT_AND_RUN: "1" } };
  }
  if (file.endsWith(".tar.gz")) {
    await must(["tar", "-xzf", file, "-C", folder, "--strip-components=1"]);
    return { command: [join(folder, "starspace-studio")] };
  }
  if (file.endsWith(".zip")) {
    await must(["ditto", "-x", "-k", file, folder]);
    const bundle = join(folder, "StarSpace Studio.app");
    await must(["codesign", "--verify", "--deep", "--strict", bundle]);
    return { command: [join(bundle, "Contents", "MacOS", "StarSpace Studio")] };
  }
  if (file.endsWith("-installer.exe")) {
    // The installer reads /D as the rest of the line, so it must come last and the path must have no spaces.
    await must([file, "/S", `/D=${folder}`]);
    return { command: [join(folder, "StarSpace Studio.exe")] };
  }
  return { command: [file] };
}

const kinds: Record<string, RegExp> = { linux: /\.(AppImage|tar\.gz)$/, darwin: /\.zip$/, win32: /\.exe$/ };
const wanted = kinds[process.platform];
const names = (await readdir(packages)).filter((name) => name.startsWith("StarSpace-Studio-") && wanted?.test(name));
if (names.length === 0) {
  console.error(`No packages for ${process.platform} in ${packages}`);
  process.exit(1);
}

let failed = false;
for (const name of names.sort()) {
  const folder = join(output, "apps", basename(name).replaceAll(".", "_"));
  const report = join(output, "reports", name);
  await mkdir(folder, { recursive: true });
  await mkdir(report, { recursive: true });
  try {
    const { command, env } = await prepare(join(packages, name), folder);
    const code = await run([...command, ...appArgs, "--self-test", report], env);
    // The exit code alone could come from a wrapper, so the app's own report must agree.
    const result = JSON.parse(await readFile(join(report, "result.json"), "utf8")) as { passed: boolean };
    if (code !== 0 || !result.passed) throw new Error(`exit code ${code}, passed ${result.passed}`);
    console.log(`PASS ${name}`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${name}: ${(error as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
