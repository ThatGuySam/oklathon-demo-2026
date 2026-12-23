import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import type { Settings } from "../src/shared/types";
import { checkSettings, parseSettings } from "./check-settings";

const POLL_MS = 250;

export interface StoreListeners {
  /** Someone edited the file outside the app. */
  onFileChange(settings: Settings): void;
  /** A window saved. `from` is the number that window passed to save(). */
  onSaved(settings: Settings, from: number): void;
  /** Null means the problem is over. */
  onProblem(problem: string | null): void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";

export async function writeAtomic(path: string, text: string): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    const file = await open(temporary, "w");
    try {
      await file.writeFile(text, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(temporary, path);
        return;
      } catch (error) {
        // Windows refuses to replace a file while a virus scanner or an editor has it open.
        if (attempt >= 8 || !["EPERM", "EACCES", "EBUSY"].includes(code(error))) throw error;
        await wait(20 * attempt);
      }
    }
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (code(error) === "ENOENT") return null;
    throw error;
  }
}

const toText = (settings: Settings) => `${JSON.stringify(settings, null, 2)}\n`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Waiting {
  from: number;
  settings: Settings;
  /** Values the simulator refuses. Empty when all is well. */
  refused: string[];
  done: Promise<void>;
}

/** Owns the settings file. Every read and write runs one at a time through `queue`. */
export class SettingsStore {
  current: Settings | null = null;
  problem: string | null = null;
  /** The problem is a value typed in the panel, which already says so beside the box. */
  typedHere = false;
  readonly lastGoodPath: string;
  readonly rejectedPath: string;

  /** The file text already dealt with, good or bad. Null means there was no file. */
  private knownText: string | null = null;
  /** The file text these settings came from, so our own words are never kept as a rejected edit. */
  private ownText: string | null = null;
  /** Bad or missing text seen once. It may be half written, so it is reported only if still there next time. */
  private suspect: { text: string | null } | null = null;
  private waiting: Waiting | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watching = false;

  constructor(
    readonly path: string,
    private readonly listeners: StoreListeners,
  ) {
    this.lastGoodPath = `${path}.last-good`;
    this.rejectedPath = `${path}.rejected`;
  }

  load(): Promise<Settings | null> {
    return this.run(async () => {
      await mkdir(dirname(this.path), { recursive: true });
      const text = await readText(this.path);
      this.knownText = text;
      if (text === null) return null;

      const result = parseSettings(text);
      if (result.ok) {
        this.current = result.settings;
        await writeAtomic(this.lastGoodPath, toText(result.settings));
        return this.current;
      }
      if (result.settings) {
        // Falling back would also drop everything else that changed since, such as projector corners set by hand.
        this.current = result.settings;
        this.ownText = text;
        this.setProblem(`${result.errors.join(". ")}. The app opened the other settings. Fix this value to simulate it.`);
        return this.current;
      }
      const saved = await readText(this.lastGoodPath);
      const lastGood = saved === null ? null : parseSettings(saved);
      if (lastGood?.ok) this.current = lastGood.settings;
      this.setProblem(
        `${result.errors.join(". ")}. ${this.current ? "Using the last good settings." : "There is no good copy to fall back to."}`,
      );
      return this.current;
    });
  }

  watch(): void {
    if (this.watching) return;
    this.watching = true;
    // Reading a few kilobytes four times a second is cheap. File events miss replaced files on some systems.
    const tick = async () => {
      try {
        await this.run(() => this.poll());
      } catch {
        // The file is locked or the drive is away. The next tick tries again.
      }
      if (this.watching) this.timer = setTimeout(tick, POLL_MS);
    };
    this.timer = setTimeout(tick, POLL_MS);
  }

  /** Stops watching, then waits for any write in progress. */
  async stop(): Promise<void> {
    this.watching = false;
    if (this.timer) clearTimeout(this.timer);
    await this.queue;
  }

  /** Rejects when the settings are not valid. Saves that pile up from one window are joined into the newest. */
  save(value: unknown, from = 0): Promise<void> {
    const result = checkSettings(value);
    const { settings } = result;
    const refused = result.ok ? [] : result.errors;
    // A number that is still being typed can be refused by the simulator. Turning the save away would leave the outputs
    // without every later change, so it is saved and the status file says what is wrong.
    if (!result.ok && !settings) return Promise.reject(new Error(`Settings not saved. ${result.errors.join(". ")}`));
    if (this.waiting?.from === from) {
      Object.assign(this.waiting, { settings, refused });
      return this.waiting.done;
    }
    const entry: Waiting = { from, settings: settings as Settings, refused, done: Promise.resolve() };
    this.waiting = entry;
    entry.done = this.run(() => {
      if (this.waiting === entry) this.waiting = null;
      return this.write(entry);
    });
    return entry.done;
  }

  private run<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private setProblem(problem: string | null, typedHere = false): void {
    if (problem === this.problem && typedHere === this.typedHere) return;
    this.typedHere = typedHere;
    this.problem = problem;
    this.listeners.onProblem(problem);
  }

  private async poll(): Promise<void> {
    const text = await readText(this.path);
    if (text === this.knownText) {
      this.suspect = null;
      return;
    }
    const result = text === null ? null : parseSettings(text);
    if (text !== null && result?.ok) {
      await this.accept(text, result.settings);
      return;
    }
    if (this.suspect?.text !== text || this.suspect === null) {
      this.suspect = { text };
      return;
    }
    this.suspect = null;
    this.knownText = text;
    this.setProblem(
      result && !result.ok
        ? `${result.errors.join(". ")}. The show keeps the last good settings.`
        : "The settings file was removed. The show keeps the last good settings and writes the file again at the next change.",
    );
  }

  private async accept(text: string, settings: Settings): Promise<void> {
    this.knownText = text;
    this.suspect = null;
    const changed = !same(settings, this.current);
    this.current = settings;
    this.setProblem(null);
    if (!changed) return;
    this.listeners.onFileChange(settings);
    await writeAtomic(this.lastGoodPath, toText(settings));
  }

  private async write({ settings, from, refused }: Waiting): Promise<void> {
    const onDisk = await readText(this.path);
    if (onDisk !== null) {
      const outside = parseSettings(onDisk);
      if (onDisk !== this.knownText && outside.ok && !same(outside.settings, this.current)) {
        // Someone edited the file since the last look. Their edit wins, and every window is told.
        await this.accept(onDisk, outside.settings);
        return;
      }
      // Keep a broken hand edit so the person who typed it can still fix it.
      if (!outside.ok && onDisk !== this.ownText) await writeAtomic(this.rejectedPath, onDisk);
    }
    const text = toText(settings);
    if (text !== onDisk) await writeAtomic(this.path, text);
    this.knownText = text;
    this.ownText = text;
    this.suspect = null;
    this.current = settings;
    this.setProblem(refused.length > 0 ? `${refused.join(". ")}. The simulator leaves this out until it is fixed.` : null, refused.length > 0);
    this.listeners.onSaved(settings, from);
    if (refused.length === 0) await writeAtomic(this.lastGoodPath, text);
  }
}
