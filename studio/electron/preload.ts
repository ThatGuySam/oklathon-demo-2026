import { contextBridge, ipcRenderer } from "electron";
import type { DisplayInfo, Settings, StudioBridge } from "../src/shared/types";

type Channel = "frame" | "people" | "clock";
const CHANNELS: readonly string[] = ["frame", "people", "clock"];

const listen = <T>(name: string, listener: (value: T) => void): (() => void) => {
  const handler = (_event: Electron.IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(name, handler);
  return () => {
    ipcRenderer.removeListener(name, handler);
  };
};

const versionFlag = "--studio-version=";

const bridge: StudioBridge = {
  platform: process.platform as StudioBridge["platform"],
  version: process.argv.find((arg) => arg.startsWith(versionFlag))?.slice(versionFlag.length) ?? "",
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  onSettings: (listener) => listen<Settings>("settings", listener),
  settingsPath: () => ipcRenderer.invoke("settings:path"),
  displays: () => ipcRenderer.invoke("displays:get"),
  onDisplays: (listener) => listen<DisplayInfo[]>("displays", listener),
  openOutputs: () => ipcRenderer.invoke("outputs:open"),
  closeOutputs: () => ipcRenderer.invoke("outputs:close"),
  chooseVideo: () => ipcRenderer.invoke("video:choose"),
  send: (channel, data) => {
    if (CHANNELS.includes(channel)) ipcRenderer.send("relay", channel, data);
  },
  on: (channel: Channel, listener) =>
    CHANNELS.includes(channel) ? listen<unknown>(`relay:${channel}`, listener) : () => undefined,
};

contextBridge.exposeInMainWorld("studio", bridge);

// The bridge has no way to report a rejected settings file, so the shell shows its own notice.
// The main process sends this to the control window only.
let notice: HTMLElement | null = null;
ipcRenderer.on("problem", (_event, problem: string | null) => {
  notice?.remove();
  notice = null;
  if (problem === null) return;
  notice = document.createElement("div");
  notice.setAttribute("role", "alert");
  notice.textContent = `Settings file: ${problem}`;
  Object.assign(notice.style, {
    position: "fixed",
    inset: "auto 16px 16px 16px",
    zIndex: "2147483647",
    padding: "14px 18px",
    borderRadius: "12px",
    background: "#fff3cd",
    color: "#332701",
    font: "600 16px/1.4 system-ui, sans-serif",
    maxHeight: "40vh",
    overflow: "auto",
    overflowWrap: "anywhere",
  });
  document.body.append(notice);
});
