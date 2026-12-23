#!/usr/bin/env bun
// Unpacks or installs each package for this system and starts it with --self-test.
// Exit codes: 0 every package passed, 1 one failed, 3 none failed but this computer has no graphics to test one with.
// Words after the two folders go to the app, for example --ozone-platform=headless on a Linux machine with no display.
// Write --or between options to try another way when the first does not pass, for example a different way to draw.
// It installs the Windows version into the output folder, so use it on a throwaway build machine.
import { appendFile, chmod, mkdir, readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { bestOf, type Outcome, readOutcome, waysToStart, worstOf } from "./outcome";

const [packagesArg, outputArg, ...appArgs] = process.argv.slice(2);
if (!packagesArg || !outputArg) {
  console.error("Usage: smoke.ts PACKAGES_FOLDER OUTPUT_FOLDER [APP_OPTIONS] [--or APP_OPTIONS]...");
  process.exit(2);
}
const packages = resolve(packagesArg);
const output = resolve(outputArg);

async function run(command: string[], env: Record<string, string> = {}): Promise<number> {
  console.log(`> ${command.join(" ")}`);
  const child = Bun.spawn(command, { stdout: "inherit", stderr: "inherit", env: { ...process.env, ...env } });
  const timer = setTimeout(() => child.kill(), 960_000);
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

interface Report {
  graphics?: string | null;
  problems?: string[];
}

async function start(name: string, command: string[], env: Record<string, string> | undefined, report: string) {
  await mkdir(report, { recursive: true });
  const code = await run([...command, "--self-test", report], env);
  const result = await readFile(join(report, "result.json"), "utf8").then((text) => JSON.parse(text) as Report, () => null);
  const outcome = readOutcome(code, result);
  const why =
    outcome === "passed" ? `drawn by ${result?.graphics}`
    : outcome === "not tested" ? "this computer has no graphics that the app can use"
    : result ? (result.problems?.join("; ") || `exit code ${code}`)
    : `no report, exit code ${code}`;
  console.log(`${outcome.toUpperCase()} ${name}: ${why}`);
  return { outcome, why };
}

const ways = waysToStart(appArgs);
const results: { name: string; outcome: Outcome; why: string }[] = [];
for (const name of names.sort()) {
  const folder = join(output, "apps", basename(name).replaceAll(".", "_"));
  await mkdir(folder, { recursive: true });
  const tries: { outcome: Outcome; why: string }[] = [];
  try {
    const { command, env } = await prepare(join(packages, name), folder);
    for (const [index, options] of ways.entries()) {
      const report = join(output, "reports", name, ...(ways.length > 1 ? [`try-${index + 1}`] : []));
      const label = ways.length > 1 ? `${name} with ${options.join(" ") || "no options"}` : name;
      tries.push(await start(label, [...command, ...options], env, report));
      if (tries.at(-1)?.outcome === "passed") break;
    }
  } catch (error) {
    tries.push({ outcome: "failed", why: (error as Error).message });
  }
  const outcome = bestOf(tries.map((one) => one.outcome));
  // The reason comes from the try that decided it.
  const why = tries.findLast((one) => one.outcome === outcome)?.why ?? "it was not started";
  results.push({ name, outcome, why });
}

const overall = worstOf(results.map(({ outcome }) => outcome));
const { GITHUB_ACTIONS, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `outcome=${overall.replace(" ", "-")}\n`);
if (GITHUB_STEP_SUMMARY) {
  const cell = (text: string) => text.replaceAll(/[|\r\n]+/g, " ").slice(0, 500);
  const rows = results.map(({ name, outcome, why }) => `| ${name} | ${outcome.toUpperCase()} | ${cell(why)} |`);
  await appendFile(GITHUB_STEP_SUMMARY, `| Package | Self-test | Detail |\n|---|---|---|\n${rows.join("\n")}\n\n`);
}
if (GITHUB_ACTIONS) {
  for (const { name, outcome } of results) {
    if (outcome === "not tested") console.log(`::warning title=Not tested::${name} was started, but this runner has no graphics to test it with`);
    if (outcome === "failed") console.log(`::error title=Self-test failed::${name}`);
  }
}
process.exit({ passed: 0, failed: 1, "not tested": 3 }[overall]);
