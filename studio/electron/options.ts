import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { DisplayInfo } from "../src/shared/types";

export const APP_NAME = "StarSpace Studio";

export interface Options {
  settings: string | null;
  selfTest: string | null;
  /** Everything after --cli. Null when the app should open its windows. */
  cli: string[] | null;
}

export function parseOptions(args: string[]): Options {
  const options: Options = { settings: null, selfTest: null, cli: null };
  for (let index = 0; index < args.length; index++) {
    const [name, inline] = (args[index] ?? "").split(/=(.*)/s, 2);
    if (name === "--cli") {
      options.cli = args.slice(index + 1);
      break;
    }
    if (name !== "--settings" && name !== "--self-test") continue;
    const value = inline ?? args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${name} needs a path after it`);
    if (name === "--settings") options.settings = resolve(value);
    else options.selfTest = resolve(value);
  }
  return options;
}

/** Same folder Electron uses, so the command line works without starting the app. */
export function userDataFolder(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  const home = homedir();
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), APP_NAME);
  if (platform === "darwin") return join(home, "Library", "Application Support", APP_NAME);
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), APP_NAME);
}

/** Written beside the settings file while the app runs, so an agent can see what an edit did. */
export interface AppStatus {
  updated: string;
  running: boolean;
  pid: number;
  problem: string | null;
  displays: DisplayInfo[];
  outputs: { projectorId: string; displayId: number; connected: boolean }[];
}

export const statusPath = (settingsPath: string) => `${settingsPath}.status`;
