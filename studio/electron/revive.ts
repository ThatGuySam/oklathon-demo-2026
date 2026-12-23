import type { BrowserWindow } from "electron";

/** Loads a window's page again after it crashes. The wait doubles while it keeps crashing, up to half a minute. */
export function reloadAfterCrash(window: BrowserWindow, onCrash: () => void = () => undefined): void {
  let crashes = 0;
  let last = -Infinity;
  window.webContents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit") return;
    onCrash();
    const now = performance.now();
    if (now - last > 60_000) crashes = 0;
    last = now;
    setTimeout(() => {
      if (!window.isDestroyed()) window.webContents.reload();
    }, Math.min(30_000, 1000 * 2 ** crashes++));
  });
}
