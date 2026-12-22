import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DisplayInfo, Settings } from "../src/shared/types";
import { checkSettings, parseSettings } from "./check-settings";
import { type AppStatus, statusPath, userDataFolder } from "./options";
import { writeAtomic } from "./settings-store";

export const HELP = `Usage: COMMAND [--settings FILE]

  path                 Print where the settings file is
  print [PATH]         Print all settings, or one value such as conditions.time
  set PATH VALUE       Change one value, for example: set projectors.0.custom.lumens 12000
  validate [FILE]      Check the settings file, or another file
  projectors           List the projectors in the settings
  displays             List the displays the app last saw
  status               Print what the running app reports, including a rejected edit
`;

export interface CliIo {
  out(text: string): void;
  error(text: string): void;
  /** Live displays when run inside the app. */
  displays?: DisplayInfo[];
}

const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);

const isContainer = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export function getAt(settings: Settings, path: string): unknown {
  let here: unknown = settings;
  for (const key of path.split(".")) {
    if (!isContainer(here) || !Object.hasOwn(here, key)) throw new Error(`There is no setting at ${path}`);
    here = here[key];
  }
  return here;
}

/** Returns a changed copy. The caller must still check it. */
export function setAt(settings: Settings, path: string, raw: string): unknown {
  const copy: unknown = structuredClone(settings);
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  if (last === "" || FORBIDDEN.has(last)) throw new Error(`${path} is not a setting`);
  let here: unknown = copy;
  for (const key of keys) {
    if (!isContainer(here)) throw new Error(`There is no setting at ${path}`);
    // `custom` is the only optional object, so it may have to be made first.
    if (key === "custom" && !Object.hasOwn(here, key)) here[key] = {};
    if (!Object.hasOwn(here, key)) throw new Error(`There is no setting at ${path}`);
    here = here[key];
  }
  if (!isContainer(here)) throw new Error(`There is no setting at ${path}`);
  if (Array.isArray(here) && !Object.hasOwn(here, last)) throw new Error(`There is no item ${last} at ${path}`);

  let value: unknown = raw;
  try {
    value = JSON.parse(raw);
    // A display named 2 is still text when the setting it replaces is text.
    if (typeof here[last] === "string" && typeof value !== "string") value = raw;
  } catch {
    // Plain words, dates and times are text.
  }
  here[last] = value;
  return copy;
}

async function readSettings(path: string): Promise<Settings> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error(`There is no settings file at ${path}. Start the app once to make it, or pass --settings FILE.`);
  }
  const result = parseSettings(text);
  if (!result.ok) throw new Error(`${path} has mistakes:\n- ${result.errors.join("\n- ")}`);
  return result.settings;
}

async function readStatus(settingsPath: string): Promise<AppStatus> {
  let status: AppStatus;
  try {
    status = JSON.parse(await readFile(statusPath(settingsPath), "utf8")) as AppStatus;
  } catch {
    throw new Error("The app has not written a status file yet. Start the app with this settings file first.");
  }
  if (status.running) {
    try {
      process.kill(status.pid, 0);
    } catch (error) {
      // EPERM means the process exists but belongs to someone else.
      if ((error as NodeJS.ErrnoException).code !== "EPERM") status.running = false;
    }
  }
  return status;
}

/** Returns the exit code: 0 done, 1 failed, 2 wrong usage. */
export async function runCli(args: string[], io: CliIo): Promise<number> {
  const rest = [...args];
  let path = join(userDataFolder(), "settings.json");
  const flag = rest.findIndex((arg) => arg === "--settings" || arg.startsWith("--settings="));
  if (flag >= 0) {
    const inline = rest[flag]?.startsWith("--settings=") ? rest[flag]?.slice("--settings=".length) : undefined;
    const value = inline ?? rest[flag + 1];
    if (!value) {
      io.error("--settings needs a path after it");
      return 2;
    }
    path = resolve(value);
    rest.splice(flag, inline === undefined ? 2 : 1);
  }
  const [command, first, second, ...extra] = rest;
  const json = (value: unknown) => io.out(JSON.stringify(value, null, 2));

  try {
    if (command === "path" && first === undefined) {
      io.out(path);
      return 0;
    }
    if (command === "print" && second === undefined) {
      const settings = await readSettings(path);
      json(first === undefined ? settings : getAt(settings, first));
      return 0;
    }
    if (command === "set" && first !== undefined && second !== undefined && extra.length === 0) {
      const settings = await readSettings(path);
      const result = checkSettings(setAt(settings, first, second));
      if (!result.ok) throw new Error(`Nothing was changed:\n- ${result.errors.join("\n- ")}`);
      await writeAtomic(path, `${JSON.stringify(result.settings, null, 2)}\n`);
      io.out(`${first} = ${JSON.stringify(getAt(result.settings, first))}`);
      return 0;
    }
    if (command === "validate" && second === undefined) {
      const file = first === undefined ? path : resolve(first);
      await readSettings(file);
      io.out(`${file} is valid`);
      return 0;
    }
    if (command === "projectors" && first === undefined) {
      const settings = await readSettings(path);
      json(
        settings.projectors.map((projector, index) => ({
          path: `projectors.${index}`,
          id: projector.id,
          spec: projector.spec,
          custom: projector.custom ?? {},
          enabled: projector.enabled,
          wall: projector.wall,
          displayId: projector.displayId,
          displayLabel: projector.displayLabel,
        })),
      );
      return 0;
    }
    if (command === "displays" && first === undefined) {
      if (io.displays) json({ live: true, displays: io.displays });
      else {
        const status = await readStatus(path);
        json({ live: status.running, asOf: status.updated, displays: status.displays });
      }
      return 0;
    }
    if (command === "status" && first === undefined) {
      json(await readStatus(path));
      return 0;
    }
  } catch (error) {
    io.error((error as Error).message);
    return 1;
  }
  io.error(HELP);
  return 2;
}
