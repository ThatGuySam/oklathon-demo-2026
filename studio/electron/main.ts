import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, systemPreferences, type WebPreferences } from "electron";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Settings } from "../src/shared/types";
import { runCli } from "./cli";
import { forWindow, fromWindow, ORIGIN, pathToUrl } from "./media-url";
import { type AppStatus, APP_NAME, type Options, parseOptions, statusPath } from "./options";
import { listDisplays, Outputs } from "./outputs";
import { registerScheme, serveApp } from "./protocol";
import { runSelfTest, writeSelfTestSettings } from "./self-test";
import { SettingsStore, writeAtomic } from "./settings-store";

const RELAYED = new Set(["frame", "people", "clock"]);

let options: Options;
try {
  options = parseOptions(process.argv.slice(1));
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}

app.setName(APP_NAME);
// A self-test gets its own profile, so it never touches a running show or its settings.
app.setPath("userData", options.selfTest ? join(options.selfTest, "profile") : join(app.getPath("appData"), APP_NAME));
app.enableSandbox();
registerScheme();

// Outputs must keep drawing while another window has focus or covers them.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");
// Test machines have no graphics card, and Chromium turns off software WebGL unless asked.
if (options.selfTest) {
  app.commandLine.appendSwitch("enable-unsafe-swiftshader");
  // They have no camera either. Chromium can stand in with a moving test picture, or with a file if one is given.
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
}
// Wayland does not let an app choose which display its window is on. XWayland does.
if (
  process.platform === "linux" &&
  process.env.WAYLAND_DISPLAY &&
  process.env.DISPLAY &&
  !app.commandLine.hasSwitch("ozone-platform")
) {
  app.commandLine.appendSwitch("ozone-platform", "x11");
}

// The self-test edits and deletes its settings file, so it only ever works on a copy.
const settingsPath = options.selfTest
  ? join(options.selfTest, "settings.json")
  : (options.settings ?? join(app.getPath("userData"), "settings.json"));
const webPreferences: WebPreferences = {
  preload: join(app.getAppPath(), "dist-electron", "preload.cjs"),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webviewTag: false,
  spellcheck: false,
  backgroundThrottling: false,
  autoplayPolicy: "no-user-gesture-required",
  additionalArguments: [`--studio-version=${app.getVersion()}`],
};

let control: BrowserWindow | null = null;
const chosenVideos = new Set<string>();

const outputs = new Outputs(
  () => control,
  webPreferences,
  () => writeStatus(true),
);

const store = new SettingsStore(settingsPath, {
  onFileChange: (settings) => {
    broadcast("settings", forWindow(settings));
    afterSettings(settings);
  },
  onSaved: (settings, from) => {
    broadcast("settings", forWindow(settings), from);
    afterSettings(settings);
  },
  onProblem: () => {
    showProblem();
    writeStatus(true);
  },
});

function appWindows(): BrowserWindow[] {
  return control && !control.isDestroyed() ? [control, ...outputs.windows()] : outputs.windows();
}

function broadcast(channel: string, value: unknown, except = 0): void {
  for (const window of appWindows()) {
    if (window.webContents.id !== except) window.webContents.send(channel, value);
  }
}

function afterSettings(settings: Settings): void {
  outputs.settingsChanged(settings);
  showProblem();
}

function showProblem(): void {
  if (!control || control.isDestroyed()) return;
  control.setTitle(store.problem ? `${APP_NAME}: problem in the settings file` : APP_NAME);
  // With the controls hidden, this window may itself be on the wall. The title and status file still say what is wrong.
  control.webContents.send("problem", store.current?.view.hideControls ? null : store.problem);
}

let statusWrite: Promise<unknown> = Promise.resolve();
let stopped = false;
function writeStatus(running: boolean): void {
  // Windows that close during shutdown must not report the app as running again.
  if (!app.isReady() || stopped) return;
  stopped = !running;
  const status: AppStatus = {
    updated: new Date().toISOString(),
    running,
    pid: process.pid,
    problem: store.problem,
    displays: listDisplays(),
    outputs: outputs.describe(),
  };
  statusWrite = statusWrite
    .then(() => writeAtomic(statusPath(settingsPath), `${JSON.stringify(status, null, 2)}\n`))
    .catch((error: Error) => console.error(`Could not write the status file: ${error.message}`));
}

/** Only our own pages, in their main frame, may call the main process. */
function trusted(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame.parent === null && frame.url.startsWith(`${ORIGIN}/`);
}

function handle(channel: string, action: (event: Electron.IpcMainInvokeEvent, value: unknown) => unknown): void {
  ipcMain.handle(channel, (event, value: unknown) => {
    if (!trusted(event)) throw new Error("Not allowed");
    return action(event, value);
  });
}

function connectBridge(): void {
  handle("settings:get", () => (store.current ? forWindow(store.current) : null));
  handle("settings:save", (event, value) => store.save(fromWindow(value), event.sender.id));
  handle("settings:path", () => settingsPath);
  handle("displays:get", () => listDisplays());
  handle("outputs:open", () => {
    if (!store.current) throw new Error("Save the settings before opening outputs.");
    return outputs.openAll(store.current);
  });
  handle("outputs:close", () => outputs.closeAll());
  handle("video:choose", async () => {
    if (!control) return null;
    const result = await dialog.showOpenDialog(control, {
      title: "Choose a show video",
      properties: ["openFile"],
      filters: [{ name: "Video", extensions: ["mp4", "m4v", "mov", "webm"] }],
    });
    const path = result.canceled ? undefined : result.filePaths[0];
    if (!path) return null;
    chosenVideos.add(path);
    return pathToUrl(path);
  });
  ipcMain.on("relay", (event, channel: unknown, data: unknown) => {
    if (typeof channel === "string" && RELAYED.has(channel) && trusted(event)) {
      broadcast(`relay:${channel}`, data, event.sender.id);
    }
  });
}

function lockDown(): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-frame-navigate", (event) => event.preventDefault());
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin, details) => {
    return permission === "media" && origin.replace(/\/$/, "") === ORIGIN && details.mediaType !== "audio";
  });
  session.defaultSession.setPermissionRequestHandler((_contents, permission, done, details) => {
    if (!details.isMainFrame || !details.requestingUrl.startsWith(`${ORIGIN}/`)) {
      done(false);
      return;
    }
    // Hiding the controls puts the page in full screen.
    if (permission === "fullscreen") {
      done(true);
      return;
    }
    const types = "mediaTypes" in details ? (details.mediaTypes ?? []) : [];
    if (permission !== "media" || types.length === 0 || types.some((type) => type !== "video")) {
      done(false);
      return;
    }
    // The self-test's made-up camera needs no question, and nobody is there to answer one.
    if (process.platform !== "darwin" || options.selfTest) {
      done(true);
      return;
    }
    systemPreferences.askForMediaAccess("camera").then(done, () => done(false));
  });
  // The app is offline. Nothing in it may reach the network, whatever a page asks for.
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_details, done) => done({ cancel: true }),
  );
}

function openControl(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0b0d12",
    title: APP_NAME,
    webPreferences,
  });
  control = window;
  window.on("page-title-updated", (event) => event.preventDefault());
  window.webContents.on("did-finish-load", showProblem);
  window.on("closed", () => {
    control = null;
    outputs.closeAll();
    app.quit();
  });
  void window.loadURL(`${ORIGIN}/index.html`);
  return window;
}

async function start(): Promise<void> {
  await app.whenReady();
  if (options.selfTest) {
    await mkdir(options.selfTest, { recursive: true });
    if (options.settings) await copyFile(options.settings, settingsPath);
    else await writeSelfTestSettings(settingsPath);
  }
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  await store.load();
  serveApp(
    join(app.getAppPath(), "dist"),
    (path) => chosenVideos.has(path) || store.current?.show.source === path,
  );
  lockDown();
  connectBridge();

  const displaysChanged = () => {
    broadcast("displays", listDisplays());
    outputs.displaysChanged();
    writeStatus(true);
  };
  screen.on("display-added", displaysChanged);
  screen.on("display-removed", displaysChanged);
  screen.on("display-metrics-changed", displaysChanged);

  const window = openControl();
  store.watch();
  writeStatus(true);

  if (options.selfTest) {
    const passed = await runSelfTest({ folder: options.selfTest, control: window, outputs, store });
    outputs.closeAll();
    await store.stop();
    writeStatus(false);
    await statusWrite;
    app.exit(passed ? 0 : 1);
  }
}

let finished = false;
app.on("before-quit", (event) => {
  if (finished || !app.isReady() || options.cli) return;
  // Wait for the last save, so closing the app right after a change does not lose it.
  event.preventDefault();
  outputs.closeAll();
  void store
    .stop()
    .then(() => {
      writeStatus(false);
      return statusWrite;
    })
    .finally(() => {
      finished = true;
      app.quit();
    });
});
app.on("window-all-closed", () => {
  if (!options.selfTest) app.quit();
});

if (options.cli) {
  const args = options.settings ? ["--settings", options.settings, ...options.cli] : options.cli;
  void app
    .whenReady()
    .then(() =>
      runCli(args, {
        out: (text) => process.stdout.write(`${text}\n`),
        error: (text) => process.stderr.write(`${text}\n`),
        displays: listDisplays(),
      }),
    )
    .then((code) => app.exit(code));
} else if (!app.requestSingleInstanceLock()) {
  console.error("StarSpace Studio is already running.");
  app.exit(1);
} else {
  app.on("second-instance", () => {
    if (control?.isMinimized()) control.restore();
    control?.focus();
  });
  start().catch((error: Error) => {
    console.error(error);
    if (!options.selfTest) dialog.showErrorBox("StarSpace Studio could not start", error.message);
    app.exit(1);
  });
}
