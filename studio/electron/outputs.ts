import { BrowserWindow, type Display, powerSaveBlocker, screen, type WebPreferences } from "electron";
import type { DisplayInfo, ProjectorSetup, Settings } from "../src/shared/types";
import { assignDisplays, findReturned, type Placement } from "./assign-displays";
import { ORIGIN } from "./media-url";

export function toInfo(display: Display): DisplayInfo {
  return {
    id: display.id,
    label: display.label,
    // Electron counts in scaled units. Projectors are chosen by real pixels.
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor),
    scale: display.scaleFactor,
    primary: display.id === screen.getPrimaryDisplay().id,
    internal: display.internal,
  };
}

export const listDisplays = (): DisplayInfo[] => screen.getAllDisplays().map(toInfo);

interface Output {
  /** Null while its display is unplugged. */
  window: BrowserWindow | null;
  display: DisplayInfo;
  /** What the settings asked for when this output was placed. */
  asked: string;
}

const askedFor = (projector: ProjectorSetup) => JSON.stringify([projector.displayId, projector.displayLabel]);

export class Outputs {
  private readonly open = new Map<string, Output>();
  private readonly lastUsed = new Map<string, DisplayInfo>();
  private awake: number | null = null;

  constructor(
    private readonly control: () => BrowserWindow | null,
    private readonly webPreferences: WebPreferences,
    private readonly onChange: () => void,
  ) {}

  get isOpen(): boolean {
    return this.open.size > 0;
  }

  windows(): BrowserWindow[] {
    return [...this.open.values()].flatMap((output) => (output.window ? [output.window] : []));
  }

  windowFor(projectorId: string): BrowserWindow | null {
    return this.open.get(projectorId)?.window ?? null;
  }

  describe(): { projectorId: string; displayId: number; connected: boolean }[] {
    return [...this.open].map(([projectorId, output]) => ({
      projectorId,
      displayId: output.display.id,
      connected: output.window !== null,
    }));
  }

  openAll(settings: Settings): Placement[] {
    const placements = this.arrange(settings, new Map());
    this.onChange();
    return placements;
  }

  /** Follows a settings change while outputs are open. Outputs whose display choice did not change stay put. */
  settingsChanged(settings: Settings): void {
    if (!this.isOpen) return;
    const enabled = settings.projectors.filter((projector) => projector.enabled);
    const unchanged = enabled.every((projector) => this.open.get(projector.id)?.asked === askedFor(projector));
    if (unchanged && enabled.length === this.open.size) return;
    const pinned = new Map<string, number>();
    for (const projector of enabled) {
      const output = this.open.get(projector.id);
      if (output?.asked === askedFor(projector)) pinned.set(projector.id, output.display.id);
    }
    this.arrange(settings, pinned);
    this.onChange();
  }

  displaysChanged(): void {
    if (!this.isOpen) return;
    const displays = listDisplays();
    const connected = (output: Output) => displays.some((display) => display.id === output.display.id);
    const inUse = new Set<number>();
    for (const output of this.open.values()) if (output.window && connected(output)) inUse.add(output.display.id);

    for (const [projectorId, output] of this.open) {
      if (output.window && connected(output)) {
        this.fit(output);
        continue;
      }
      this.closeWindow(output);
      const returned = findReturned(output.display, displays, inUse);
      if (!returned) continue;
      inUse.add(returned.id);
      output.display = returned;
      output.window = this.createWindow(projectorId, returned);
    }
    this.onChange();
  }

  closeAll(): void {
    if (!this.isOpen) return;
    for (const output of this.open.values()) this.closeWindow(output);
    this.open.clear();
    this.keepAwake(false);
    this.onChange();
    this.control()?.focus();
  }

  private arrange(settings: Settings, pinned: Map<string, number>): Placement[] {
    const displays = listDisplays();
    const control = this.control();
    const placements = assignDisplays({
      // An output waiting for its own display keeps waiting. It must not jump onto another one mid-show.
      projectors: settings.projectors.filter(({ id }) => !pinned.has(id) || this.open.get(id)?.window),
      displays,
      controlDisplayId: control ? screen.getDisplayMatching(control.getBounds()).id : null,
      pinned,
      lastUsed: this.lastUsed,
    });
    const wanted = new Map(placements.map((placement) => [placement.projectorId, placement.displayId]));

    for (const [projectorId, output] of this.open) {
      const waiting = pinned.has(projectorId) && !output.window;
      if (waiting || (output.window && wanted.get(projectorId) === output.display.id)) continue;
      this.closeWindow(output);
      this.open.delete(projectorId);
    }
    for (const { projectorId, displayId } of placements) {
      const projector = settings.projectors.find(({ id }) => id === projectorId);
      const display = displays.find(({ id }) => id === displayId);
      if (!projector || !display) continue;
      const running = this.open.get(projectorId);
      if (running) {
        running.asked = askedFor(projector);
        continue;
      }
      this.lastUsed.set(projectorId, display);
      this.open.set(projectorId, {
        window: this.createWindow(projectorId, display),
        display,
        asked: askedFor(projector),
      });
    }
    this.keepAwake(this.isOpen);
    return placements;
  }

  private createWindow(projectorId: string, display: DisplayInfo): BrowserWindow {
    const mac = process.platform === "darwin";
    const window = new BrowserWindow({
      ...this.boundsOf(display),
      show: false,
      frame: false,
      hasShadow: false,
      backgroundColor: "#000000",
      title: `StarSpace Studio output ${projectorId}`,
      autoHideMenuBar: true,
      skipTaskbar: true,
      // macOS gives each fullscreen window its own Space, which slides in and can hide the control window.
      // A plain window above the menu bar avoids that.
      ...(mac
        ? { enableLargerThanScreen: true, fullscreenable: false, movable: false, resizable: false, roundedCorners: false }
        : {}),
      webPreferences: this.webPreferences,
    });
    window.on("page-title-updated", (event) => event.preventDefault());
    window.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || input.key !== "Escape") return;
      event.preventDefault();
      // Closing the window inside its own input event can crash it.
      setImmediate(() => this.closeAll());
    });
    window.webContents.on("dom-ready", () => {
      // The output page may set data-pointer="show" on <html> while someone drags corners.
      void window.webContents.insertCSS(
        'html:not([data-pointer="show"]), html:not([data-pointer="show"]) * { cursor: none !important; }',
      );
    });
    window.webContents.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit") return;
      setTimeout(() => {
        if (!window.isDestroyed()) window.webContents.reload();
      }, 1000);
    });
    window.on("closed", () => {
      if (this.open.get(projectorId)?.window !== window) return;
      this.open.delete(projectorId);
      if (!this.isOpen) this.keepAwake(false);
      this.onChange();
    });
    window.once("ready-to-show", () => {
      window.showInactive();
      window.setBounds(this.boundsOf(display));
      if (mac) window.setAlwaysOnTop(true, "screen-saver");
      else window.setFullScreen(true);
    });
    void window.loadURL(`${ORIGIN}/output.html?projector=${encodeURIComponent(projectorId)}`);
    return window;
  }

  /** After a resolution change. */
  private fit(output: Output): void {
    const current = listDisplays().find((display) => display.id === output.display.id);
    if (!output.window || !current) return;
    output.display = current;
    const bounds = this.boundsOf(current);
    const now = output.window.getBounds();
    if (now.x === bounds.x && now.y === bounds.y && now.width === bounds.width && now.height === bounds.height) return;
    output.window.setBounds(bounds);
  }

  private boundsOf(display: DisplayInfo): Electron.Rectangle {
    const live = screen.getAllDisplays().find(({ id }) => id === display.id);
    return (live ?? screen.getPrimaryDisplay()).bounds;
  }

  private closeWindow(output: Output): void {
    const { window } = output;
    // Cleared first so the "closed" handler knows this was on purpose.
    output.window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  private keepAwake(on: boolean): void {
    if (on && this.awake === null) this.awake = powerSaveBlocker.start("prevent-display-sleep");
    if (!on && this.awake !== null) {
      powerSaveBlocker.stop(this.awake);
      this.awake = null;
    }
  }
}
