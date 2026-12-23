import { BrowserWindow, type Display, powerSaveBlocker, screen, type WebPreferences } from "electron";
import type { ProjectorSetup, Settings } from "../src/shared/types";
import { assignDisplays, findReturned, type PlacedDisplay, type Placement } from "./assign-displays";
import { ORIGIN } from "./media-url";
import { reloadAfterCrash } from "./revive";

const SETTLE_MS = 10_000;
const LOOK_MS = 2000;
/** How long the page may take to bring its own picture back before it is loaded again. */
const LOST_MS = 10_000;
/** A busy computer can keep a page from answering for a while, although its last picture is still up. */
const SILENT_MS = 30_000;
/** A page that never drew anything gets longer, because the first picture is slow without a graphics card. */
const STARTING_MS = 60_000;

export function toInfo(display: Display): PlacedDisplay {
  return {
    id: display.id,
    label: display.label,
    // Electron counts in scaled units. Projectors are chosen by real pixels.
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor),
    scale: display.scaleFactor,
    primary: display.id === screen.getPrimaryDisplay().id,
    internal: display.internal,
    x: display.bounds.x,
    y: display.bounds.y,
  };
}

export const listDisplays = (): PlacedDisplay[] => screen.getAllDisplays().map(toInfo);

/** "starting" until the page first draws. "lost" when the graphics card or the page stopped drawing. */
export type PictureState = "starting" | "ok" | "lost";

export interface OutputStatus {
  projectorId: string;
  displayId: number;
  connected: boolean;
  /** Null while the display is unplugged. */
  picture: PictureState | null;
  /** True when the desktop did not put the window on its display. */
  misplaced: boolean;
}

interface Output {
  /** Null while its display is unplugged. */
  window: BrowserWindow | null;
  display: PlacedDisplay;
  /** The display as it was when every display was last in its place. */
  home: PlacedDisplay;
  /** Found again by its looks a moment ago, so it may still turn out to be its twin. */
  unsure: boolean;
  picture: PictureState;
  /** Some tiling desktops, such as Sway, ignore the place an app asks for. */
  misplaced: boolean;
  /** When the picture was last fine, or the page last loaded. */
  since: number;
  reloads: number;
  /** Waiting for the page to answer. */
  asking: boolean;
  /** What the settings asked for when this output was placed. */
  asked: string;
}

const askedFor = (projector: ProjectorSetup) => JSON.stringify([projector.displayId, projector.displayLabel]);

/** Asked in the page itself. It must not touch the canvas before the page has made its own drawing context. */
const LOOK = `(() => {
  if (document.documentElement.dataset.ready !== "1") return "starting";
  const gl = document.querySelector("#output")?.getContext("webgl2");
  return gl && !gl.isContextLost() ? "ok" : "lost";
})()`;

export class Outputs {
  private readonly open = new Map<string, Output>();
  private readonly lastUsed = new Map<string, PlacedDisplay>();
  private awake: number | null = null;
  private settling: ReturnType<typeof setTimeout> | undefined;
  private looking: ReturnType<typeof setInterval> | undefined;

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

  /** True when an output hides the window with the controls, so nobody can press Stop there. */
  coversControl(): boolean {
    const display = this.controlDisplayId();
    return display !== null && [...this.open.values()].some((output) => output.window && output.display.id === display);
  }

  /** One sentence for each output that shows nothing, or shows it in the wrong place. */
  problems(): string[] {
    return [...this.open].flatMap(([projectorId, output]) => {
      if (!output.window) return [`The display for projector ${projectorId} is not connected.`];
      if (output.misplaced) {
        return [`The desktop put the output for projector ${projectorId} on another display. Move it with the desktop's own keys, or use a desktop that lets apps place their windows.`];
      }
      return output.picture === "lost" ? [`The output for projector ${projectorId} has lost its picture. The app is trying to bring it back.`] : [];
    });
  }

  describe(): OutputStatus[] {
    return [...this.open].map(([projectorId, output]) => ({
      projectorId,
      displayId: output.display.id,
      connected: output.window !== null,
      picture: output.window ? output.picture : null,
      misplaced: output.misplaced,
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
    const isConnected = (output: Output) => displays.some((display) => display.id === output.display.id);
    // Two identical projectors can come back one after the other, and move while they do. So a display found by its
    // looks is only certain once they have all been back for a while.
    const looking = [...this.open].filter(([, output]) => !output.window || !isConnected(output) || output.unsure);
    const settled = [...this.open.values()].filter((output) => !looking.some(([, other]) => other === output));
    const found = findReturned(
      looking.map(([projectorId, output]) => ({ projectorId, display: output.home })),
      displays,
      new Set(settled.map((output) => output.display.id)),
    );
    for (const output of settled) this.fit(output);
    // Every window that has to move goes first, so two outputs never share a display on the way.
    const moving = looking.filter(([projectorId, output]) => {
      if (output.window && isConnected(output) && found.get(projectorId)?.id === output.display.id) {
        this.fit(output);
        return false;
      }
      this.closeWindow(output);
      return true;
    });
    for (const [projectorId, output] of moving) {
      const returned = found.get(projectorId);
      if (!returned) continue;
      output.display = returned;
      output.unsure = true;
      this.createWindow(projectorId, output);
    }
    clearTimeout(this.settling);
    if ([...this.open.values()].every((output) => output.window)) {
      this.settling = setTimeout(() => this.settle(), SETTLE_MS);
    }
    this.onChange();
  }

  /** Every display is back. Where they stand now is what a later loss is compared with. */
  private settle(): void {
    for (const [projectorId, output] of this.open) {
      if (!output.window) return;
      output.unsure = false;
      output.home = output.display;
      this.lastUsed.set(projectorId, output.display);
    }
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
    const placements = assignDisplays({
      // An output waiting for its own display keeps waiting. It must not jump onto another one mid-show.
      projectors: settings.projectors.filter(({ id }) => !pinned.has(id) || this.open.get(id)?.window),
      displays,
      controlDisplayId: this.controlDisplayId(),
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
      const output: Output = {
        window: null,
        display,
        home: display,
        unsure: false,
        picture: "starting",
        misplaced: false,
        since: 0,
        reloads: 0,
        asking: false,
        asked: askedFor(projector),
      };
      this.open.set(projectorId, output);
      this.createWindow(projectorId, output);
    }
    this.keepAwake(this.isOpen);
    return placements;
  }

  private controlDisplayId(): number | null {
    const control = this.control();
    return control && !control.isDestroyed() ? screen.getDisplayMatching(control.getBounds()).id : null;
  }

  private createWindow(projectorId: string, output: Output): void {
    const { display } = output;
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
    reloadAfterCrash(window, () => {
      this.setPicture(output, window, "lost");
      // The new page gets its own time, and the old one will never answer.
      if (output.window === window) Object.assign(output, { asking: false, since: performance.now() });
    });
    window.on("closed", () => {
      if (this.open.get(projectorId)?.window !== window) return;
      this.open.delete(projectorId);
      if (!this.isOpen) this.keepAwake(false);
      this.onChange();
    });
    window.once("ready-to-show", () => {
      // An output on top of the controls takes the keyboard too, or Escape would go to the window nobody can see.
      if (display.id === this.controlDisplayId()) window.show();
      else window.showInactive();
      window.setBounds(this.boundsOf(display));
      if (mac) window.setAlwaysOnTop(true, "screen-saver");
      else window.setFullScreen(true);
    });
    void window.loadURL(`${ORIGIN}/output.html?projector=${encodeURIComponent(projectorId)}`);
    Object.assign(output, { window, picture: "starting", misplaced: false, since: performance.now(), reloads: 0, asking: false });
  }

  /** Looks at every output now. It also runs every two seconds while outputs are open. */
  async look(): Promise<void> {
    await Promise.all([...this.open.values()].map((output) => this.lookAt(output)));
  }

  private async lookAt(output: Output): Promise<void> {
    const { window } = output;
    if (!window || window.isDestroyed()) return;
    const { webContents: page } = window;
    let seen: PictureState = "lost";
    if (!page.isCrashed()) {
      if (page.isLoadingMainFrame()) seen = "starting";
      else if (output.asking) {
        if (performance.now() - output.since < SILENT_MS) return;
      } else {
        output.asking = true;
        seen = (await page.executeJavaScript(LOOK).catch(() => "lost")) as PictureState;
        if (output.window !== window || window.isDestroyed()) return;
        output.asking = false;
      }
    }
    const waited = performance.now() - output.since;
    if (seen === "ok") {
      output.since = performance.now();
      output.reloads = 0;
      const misplaced = screen.getDisplayMatching(window.getBounds()).id !== output.display.id;
      const moved = misplaced !== output.misplaced;
      output.misplaced = misplaced;
      if (output.picture !== "ok") this.setPicture(output, window, "ok");
      else if (moved) this.onChange();
      return;
    }
    // Once it has been lost, a page that is loading again still has no picture.
    if (seen === "lost" || output.picture !== "starting" || waited > STARTING_MS) this.setPicture(output, window, "lost");
    const patience = seen === "starting" ? STARTING_MS : Math.min(STARTING_MS, LOST_MS * 2 ** output.reloads);
    if (waited < patience || page.isCrashed()) return;
    output.since = performance.now();
    output.reloads++;
    // A page that is stuck cannot load again until its process is gone. reloadAfterCrash then loads it.
    if (output.asking) page.forcefullyCrashRenderer();
    else page.reload();
    output.asking = false;
  }

  private setPicture(output: Output, window: BrowserWindow, picture: PictureState): void {
    if (output.window !== window || output.picture === picture) return;
    output.picture = picture;
    this.onChange();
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

  private boundsOf(display: PlacedDisplay): Electron.Rectangle {
    const live = screen.getAllDisplays().find(({ id }) => id === display.id);
    return (live ?? screen.getPrimaryDisplay()).bounds;
  }

  private closeWindow(output: Output): void {
    const { window } = output;
    // Cleared first so the "closed" handler knows this was on purpose.
    output.window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  /** Runs while outputs are open. */
  private keepAwake(on: boolean): void {
    if (!on) clearTimeout(this.settling);
    if (on) this.looking ??= setInterval(() => void this.look(), LOOK_MS);
    else {
      clearInterval(this.looking);
      this.looking = undefined;
    }
    if (on && this.awake === null) this.awake = powerSaveBlocker.start("prevent-display-sleep");
    if (!on && this.awake !== null) {
      powerSaveBlocker.stop(this.awake);
      this.awake = null;
    }
  }
}
