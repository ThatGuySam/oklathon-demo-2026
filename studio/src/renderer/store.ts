import type { Settings, StudioBridge } from "../shared/types";
import { defaultSettings } from "./defaults";

declare global {
  interface Window { studio?: StudioBridge }
}

const KEY = "starspace-studio-settings";

export type Change = "here" | "outside";

/** Holds the settings. Uses the app's settings file when there is one, otherwise this browser's storage. */
export class Store {
  private listeners = new Set<(settings: Settings, from: Change) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Shown in the panel when a save fails. */
  problem: string | null = null;

  private constructor(public current: Settings, private readonly temporary: boolean) {}

  /** `temporary` keeps changes in memory only, for screenshots and tests. */
  static async open(temporary = false): Promise<Store> {
    const saved = temporary ? null : window.studio ? await window.studio.getSettings() : readLocal();
    const store = new Store(saved ?? defaultSettings(), temporary);
    if (temporary) return store;
    if (window.studio) window.studio.onSettings((next) => store.receive(next));
    else {
      window.addEventListener("storage", (event) => {
        const next = event.key === KEY ? readLocal() : null;
        if (next) store.receive(next);
      });
    }
    // The outputs read the saved copy, so it must exist before they open.
    if (!saved) await store.save();
    return store;
  }

  listen(listener: (settings: Settings, from: Change) => void): void {
    this.listeners.add(listener);
  }

  /** Give a function that edits a copy. */
  change(edit: (draft: Settings) => void): void {
    const draft = structuredClone(this.current);
    edit(draft);
    this.current = draft;
    this.tell("here");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), 150);
  }

  /** Writes now. Await this before opening outputs. */
  async save(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.temporary) return;
    // Through JSON, because a key set to undefined is not valid in the settings file.
    const clean: Settings = JSON.parse(JSON.stringify(this.current));
    try {
      if (window.studio) await window.studio.saveSettings(clean);
      else localStorage.setItem(KEY, JSON.stringify(clean));
      this.problem = null;
    } catch (error) {
      this.problem = `These settings were not saved. ${error instanceof Error ? error.message : ""}`;
    }
  }

  private receive(next: Settings): void {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    // The outside change wins over an edit that is still waiting to be saved.
    clearTimeout(this.timer);
    this.current = next;
    this.tell("outside");
  }

  private tell(from: Change): void {
    for (const listener of this.listeners) listener(this.current, from);
  }
}

function readLocal(): Settings | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    // Only this app writes the key. A version check is enough to drop a copy from another release.
    return typeof value === "object" && value !== null && "version" in value && value.version === 1 && "view" in value
      ? (value as Settings)
      : null;
  } catch {
    return null;
  }
}
