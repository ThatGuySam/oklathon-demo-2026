import { isAbsolute, normalize, relative, resolve, win32 } from "node:path";
import type { Settings } from "../src/shared/types";

export const ORIGIN = "app://studio";
const USER_MEDIA = "/user-media/";

/** The settings file holds a plain path. Windows get this address instead, which works as a video source. */
export function pathToUrl(path: string): string {
  const name = win32.basename(path);
  return `${ORIGIN}${USER_MEDIA}${encodeURIComponent(name)}?path=${encodeURIComponent(path)}`;
}

export function urlToPath(address: string): string | null {
  if (!address.startsWith(`${ORIGIN}${USER_MEDIA}`)) return null;
  return new URL(address).searchParams.get("path");
}

export function forWindow(settings: Settings): Settings {
  const { source } = settings.show;
  if (source === "built-in") return settings;
  return { ...settings, show: { ...settings.show, source: pathToUrl(source) } };
}

/** Takes unchecked data from a window. The store checks it afterwards. */
export function fromWindow(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const show = (value as { show?: unknown }).show;
  if (typeof show !== "object" || show === null) return value;
  const source = (show as { source?: unknown }).source;
  const path = typeof source === "string" ? urlToPath(source) : null;
  return path === null ? value : { ...value, show: { ...show, source: path } };
}

/** The file inside `root` for an app address, or null when the address points anywhere else. */
export function pageFile(address: string, root: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(new URL(address).pathname);
  } catch {
    return null;
  }
  if (path.includes("\0")) return null;
  const file = resolve(root, `.${normalize(`/${path}`)}`);
  const inside = relative(root, file);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return null;
  return file;
}

/** Null means send the whole file. "bad" means the range is outside the file. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "bad" | null {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, from = "", to = ""] = match;
  if (from === "" && to === "") return null;
  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from);
  const end = from === "" || to === "" ? size - 1 : Math.min(Number(to), size - 1);
  return start > end || start >= size ? "bad" : { start, end };
}
