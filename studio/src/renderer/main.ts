import "../ui/style.css";
import { verdict, type Verdict } from "../light";
import { resolveSpec } from "../projectors";
import { createScene, type Overlay, type ViewName } from "../scene";
import type { Corners, Person, Settings, Wall } from "../shared/types";
import type { Tracker } from "../tracking";
import { cornerHandles } from "../ui/corners";
import { dayBar } from "../ui/day";
import { button, choice, h, toggle } from "../ui/dom";
import { heatLayer } from "../ui/heatmap";
import { createPanel, type TrackingView } from "../ui/panel";
import { roundCorners, withCount } from "./defaults";
import { onReport, sendFrame, type Flash } from "./link";
import { Picture } from "./picture";
import { Play } from "./play";
import { pretendDancer } from "./pretend";
import { Store } from "./store";

// ?demo keeps settings in memory and reads them from the address. scripts/proof.ts uses it for screenshots.
const params = new URLSearchParams(location.search);
const demo = params.has("demo");
const store = await Store.open(demo);
if (demo) store.change(fromAddress);

const root = document.documentElement;
const stage = document.querySelector<HTMLElement>("#stage")!;
const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;

const picture = new Picture(() => panel.notice("video", picture.problem));
let flash: Flash = null;
const studio = openScene();

function openScene(): ReturnType<typeof createScene> {
  try {
    return createScene({ canvas, front: picture.front, east: picture.east });
  } catch (error) {
    // Without this the window would stay blank with no reason given.
    stage.append(h("p", { class: "no-graphics", aria: { role: "alert" } }, error instanceof Error ? error.message : "The 3D view could not start."));
    throw error;
  }
}
const play = new Play();
let people: Person[] = [];
let tracker: Tracker | null = null;
let track: TrackingView = { message: "Tracking is off.", fps: 0, state: "off", cameras: [], pretend: params.has("dancer") };

// ---------- controls ----------
const panel = createPanel(store, {
  async openOutputs() {
    await store.save();
    if (!window.studio) return "Outputs need the desktop app.";
    const opened = await window.studio.openOutputs();
    return opened.length === 0 ? "No projector is on, so nothing was sent." : `Sending to ${opened.length} ${opened.length === 1 ? "screen" : "screens"}. Press Escape on a screen to stop.`;
  },
  closeOutputs: async () => { await window.studio?.closeOutputs(); panel.notice("screens", null); },
  openWindow: (id) => {
    void store.save();
    window.open(`output.html?projector=${encodeURIComponent(id)}&edit`, `output-${id}`, "width=1280,height=800");
  },
  async chooseVideo() {
    const source = window.studio ? await window.studio.chooseVideo() : await pickFile();
    if (source) store.change((d) => { d.show.source = source; });
  },
  async findCameras() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      await listCameras();
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      setTrack({ message: "No camera could be opened. Check the cable and the system's camera setting.", state: "error" });
    }
  },
  markWall,
  pretend: (on) => {
    setTrack({ pretend: on });
    if (!on) receivePeople([]);
  },
  hide: askToHide,
});
document.querySelector("#side")!.append(panel.element);

const heat = heatLayer();
const day = dayBar((time) => store.change((d) => { d.conditions.time = time; }));
const overlayChoice = choice<Overlay>({
  key: "overlay", label: "Measure", value: overlayFrom(params.get("overlay")), options: [["none", "Off"], ["lux", "Brightness"], ["contrast", "Contrast"]],
  onChange: setOverlay,
});
const views = h("div", { class: "views" },
  ...([["front", "Front"], ["corner", "Corner"], ["east", "East"], ["audience", "Up close"], ["far", "Far away"], ["overview", "Overview"]] as const)
    .map(([name, label]) => button(label, () => {
      studio.setView(name);
      // From above, the beams are the point.
      if (name === "overview") showBeams(true);
    })));
const throws = toggle({ key: "throws", label: "Show beams", value: false, onChange: (on) => studio.setThrows(on) });
stage.append(heat.element, h("div", { class: "stage-top" }, views, h("div", { class: "stage-tools" }, overlayChoice, throws)), heat.legend, day.element);

function showBeams(on: boolean): void {
  const input = throws.querySelector("input");
  if (input) input.checked = on;
  studio.setThrows(on);
}
function setOverlay(next: Overlay): void {
  studio.setOverlay(next);
  heat.show(next);
}
function overlayFrom(value: string | null): Overlay {
  return value === "lux" || value === "contrast" ? value : "none";
}

// ---------- settings ----------
let judging: ReturnType<typeof setTimeout> | undefined;
let earliest: string | null = null;

function apply(settings: Settings): void {
  picture.apply(settings);
  picture.video.muted = settings.show.volume === 0;
  try {
    studio.update(settings);
    day.update(settings, earliest);
  } catch (error) {
    panel.result([], message(error));
    return;
  }
  tracker?.update(settings.tracking);
  if (settings.tracking.enabled !== trackingOn) void setTracking(settings.tracking.enabled);
  if (settings.view.hideControls !== hidden) setHidden(settings.view.hideControls);
  // The verdict searches the whole evening, so it follows a drag a few times a second instead of every step.
  judging ??= setTimeout(judge, 60);
}

function judge(): void {
  judging = undefined;
  const { projectors: list, conditions } = store.current;
  const broken: string[] = [];
  const usable = list.flatMap((setup, index) => {
    if (!setup.enabled) return [];
    try {
      return [{ setup, spec: resolveSpec(setup) }];
    } catch (error) {
      broken.push(`Projector ${index + 1} is on but cannot be used. ${message(error).replace(/^Projector \S+ cannot be used\. /, "")}`);
      return [];
    }
  });
  const walls = [...new Set(usable.map((p) => p.setup.wall))].sort((a) => (a === "front" ? -1 : 1));
  try {
    const verdicts: { wall: Wall; verdict: Verdict }[] = walls.map((wall) => ({ wall, verdict: verdict(conditions, wall, usable) }));
    earliest = verdicts[0]?.verdict.earliestGood ?? null;
    panel.result(verdicts, store.problem, broken);
    day.update(store.current, earliest);
  } catch (error) {
    panel.result([], message(error));
  }
}

const message = (error: unknown): string => (error instanceof Error ? error.message : "These settings do not work together.");

store.listen((settings, from) => {
  apply(settings);
  if (from === "outside") panel.rebuild();
});

// ---------- people ----------
let trackingOn = false;

function setTrack(next: Partial<TrackingView>): void {
  track = { ...track, ...next };
  panel.tracking(track);
  // The advice to turn on the camera is out of date once the camera runs.
  if (track.state === "searching" || track.state === "tracking") panel.notice("camera", null);
}

function receivePeople(next: Person[]): void {
  people = next;
  play.setPeople(next, performance.now());
}

async function setTracking(on: boolean): Promise<void> {
  trackingOn = on;
  if (!on) {
    tracker?.stop();
    receivePeople([]);
    return;
  }
  setTrack({ state: "loading", message: "Loading the body tracker." });
  try {
    // Loaded only when needed, so the rest of the app works without the model files.
    const { createTracker } = await import("../tracking");
    tracker ??= createTracker({
      setup: store.current.tracking,
      modelBaseUrl: "./tracking",
      onPeople: (next) => { if (!track.pretend) receivePeople(next); },
      onStatus: ({ state, fps, message: text }) => {
        const camera = track.state !== "searching" && track.state !== "tracking" && (state === "searching" || state === "tracking");
        setTrack({ state, fps, message: text });
        // Camera names appear once permission is given, and a camera may have come back.
        if (camera) void listCameras();
      },
    });
    if (!trackingOn) return;
    await tracker.start();
    await listCameras();
  } catch (error) {
    setTrack({ state: "error", message: message(error), fps: 0 });
  }
}

navigator.mediaDevices?.addEventListener("devicechange", () => void listCameras());

async function listCameras(): Promise<void> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras = devices.filter((d) => d.kind === "videoinput" && d.label).map((d) => d.label);
  if (cameras.join() !== track.cameras.join()) setTrack({ cameras });
}

function markWall(): void {
  if (!tracker?.video.videoWidth) {
    panel.notice("camera", "Turn on the camera first. Then mark the wall.");
    return;
  }
  panel.notice("camera", null);
  const view = h("canvas", { width: tracker.video.videoWidth, height: tracker.video.videoHeight });
  const frame = h("div", { class: "camera-frame" }, view);
  const said = h("p", { class: "note", aria: { role: "status" } }, "Sending to a projector already? Find it for me turns the wall black, then white, for about two seconds.");
  const findIt = button("Find it for me", async () => {
    if (flash || !tracker) return;
    findIt.disabled = true;
    said.textContent = "Looking. Keep the camera still and stay out of the beam.";
    const found = await findWall(tracker.video);
    findIt.disabled = false;
    said.textContent = found ? "Found it. Check the corners and drag any that are off." : "Could not find the picture. Check that the projector is on and the camera sees all of it, or drag the corners yourself.";
    if (!found) return;
    handles.set(found);
    store.change((d) => { d.tracking.wallCorners = roundCorners(found); });
  });
  const dialog: HTMLDialogElement = h("dialog", { class: "camera-dialog", aria: { label: "Mark the wall" } },
    h("h2", {}, "Mark the wall"),
    h("p", {}, "Drag each number to that corner of the projected picture. Start at the top left. You can also press 1 to 4 and use the arrow keys."),
    said, frame, h("div", { class: "buttons" }, findIt, button("Done", () => dialog.close(), { class: "primary" })));
  const handles = cornerHandles({
    box: frame, corners: store.current.tracking.wallCorners,
    onChange: (corners) => store.change((d) => { d.tracking.wallCorners = roundCorners(corners); }),
  });
  dialog.addEventListener("keydown", (event) => { if (handles.key(event)) event.preventDefault(); });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  const pen = view.getContext("2d");
  const copy = () => {
    if (!dialog.open) return;
    if (tracker) pen?.drawImage(tracker.video, 0, 0, view.width, view.height);
    requestAnimationFrame(copy);
  };
  copy();
}

/** Shows black, then white, and compares what the camera saw. */
async function findWall(video: HTMLVideoElement): Promise<Corners | null> {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const width = 640, height = Math.round((640 * video.videoHeight) / video.videoWidth);
  const look = () => {
    const ctx = h("canvas", { width, height }).getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(video, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  };
  try {
    const { autoWallCorners } = await import("../tracking");
    // Cameras and projectors both run late, and the camera needs time to settle.
    flash = "black";
    await wait(1000);
    const black = look();
    flash = "white";
    await wait(1000);
    return autoWallCorners(black, look());
  } finally {
    flash = null;
  }
}

function pickFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: "video/*" });
    input.addEventListener("change", () => resolve(input.files?.[0] ? URL.createObjectURL(input.files[0]) : null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

// ---------- projection mode ----------
let hidden = false;
const back = h("p", { class: "toast", hidden: true, aria: { role: "status" } }, "Press H or Escape to bring the controls back.");
const confirmHide = button("Hide controls now", () => { ask.close(); requestHidden(true); }, { class: "primary" });
const ask: HTMLDialogElement = h("dialog", { class: "ask", aria: { labelledby: "ask-title" } },
  h("h2", { id: "ask-title" }, "Hide every control?"),
  h("p", {}, "Only the building will show. Moving the mouse will not bring the controls back."),
  h("p", { class: "ask-key" }, "To bring them back, press ", h("kbd", {}, "H"), " or ", h("kbd", {}, "Esc"), "."),
  h("div", { class: "buttons" }, confirmHide, button("Cancel", () => ask.close())));
document.body.append(ask, back);

function askToHide(): void {
  if (ask.open) return;
  ask.showModal();
  confirmHide.focus();
}

function requestHidden(on: boolean): void {
  store.change((d) => { d.view.hideControls = on; d.view.mode = on ? "projection" : "preview"; });
}

function setHidden(on: boolean): void {
  hidden = on;
  root.classList.toggle("bare", on);
  studio.setThrows(!on && throws.querySelector("input")?.checked === true);
  studio.setInteractive(!on);
  studio.setOverlay(on ? "none" : currentOverlay());
  if (on) void root.requestFullscreen?.().catch(() => undefined);
  else if (document.fullscreenElement) void document.exitFullscreen();
}
function currentOverlay(): Overlay {
  return overlayFrom(overlayChoice.querySelector<HTMLInputElement>("input:checked")?.value ?? null);
}

// The browser takes Escape for itself in full screen, so leaving full screen also counts.
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && hidden) requestHidden(false); });
window.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  const typing = (event.target instanceof HTMLInputElement && ["number", "date", "text"].includes(event.target.type)) || event.target instanceof HTMLSelectElement;
  if (hidden && (event.key === "Escape" || event.key.toLowerCase() === "h")) {
    event.preventDefault();
    requestHidden(false);
  } else if (event.key.toLowerCase() === "h" && !typing && !document.querySelector("dialog.camera-dialog")) {
    event.preventDefault();
    if (ask.open) confirmHide.click();
    else askToHide();
  }
});

// ---------- run ----------
if (window.studio) {
  window.studio.onDisplays((list) => panel.displays(list));
  void window.studio.displays().then((list) => panel.displays(list));
}
panel.rebuild();
panel.tracking(track);
setOverlay(overlayFrom(params.get("overlay")));
if (store.current.view.hideControls && !demo) {
  // The app started with hidden controls, so nobody has been told how to get them back.
  back.hidden = false;
  setTimeout(() => { back.hidden = true; }, 6000);
}
const viewName = params.get("camera");
if (viewName) studio.setView(viewName as ViewName);
if (params.has("beams")) showBeams(true);
apply(store.current);
if (demo) {
  studio.settle();
  // scripts/proof.ts compares what the graphics card draws with the light module's numbers.
  Object.assign(window, { measure: studio.measure });
}
const seek = Number(params.get("seek") ?? NaN);
if (Number.isFinite(seek)) picture.video.addEventListener("loadeddata", () => { picture.video.currentTime = seek; }, { once: true });

canvas.addEventListener("webglcontextlost", () => {
  console.error("The graphics card stopped drawing.");
  panel.notice("graphics", "The graphics card stopped drawing. If the view does not come back, restart the app.");
});
canvas.addEventListener("webglcontextrestored", () => {
  picture.redraw();
  studio.restore(store.current);
  panel.notice("graphics", null);
});

const backTimers = new Map<string, ReturnType<typeof setTimeout>>();
onReport(({ projectorId, picture: state }) => {
  const number = store.current.projectors.findIndex((p) => p.id === projectorId) + 1;
  if (number === 0) return;
  const about = `output ${projectorId}` as const;
  clearTimeout(backTimers.get(projectorId));
  panel.notice(about, state === "lost"
    ? `Projector ${number} went black because the graphics card restarted. The picture should come back by itself.`
    : `Projector ${number} went black when the graphics card restarted. The picture is back. Check it on the wall.`);
  if (state === "back") backTimers.set(projectorId, setTimeout(() => panel.notice(about, null), 60_000));
  // A window that dies while its picture is gone cannot say so. Its last report must not stay up for ever.
  else backTimers.set(projectorId, setTimeout(() => panel.notice(about, null), 30_000));
});

let last = performance.now();
let drawn = 0;
/** Slow graphics cards get a new picture every second frame. The view and the fish still move on every frame. */
let every = 1;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const settings = store.current;
  if (track.pretend) receivePeople([pretendDancer(now)]);
  const playing = settings.tracking.enabled || track.pretend;
  if (playing) play.step((now - last) / 1000);
  last = now;

  const state = playing ? play.state : null;
  const east = settings.projectors.some((p) => p.enabled && p.wall === "east");
  if (drawn > 120 && studio.stats.fps > 0 && studio.stats.fps < 45) every = 2;
  if (drawn % every === 0 && picture.draw(settings, { people, play: state, timeMs: now, flash }, east)) studio.pictureChanged();
  sendFrame({ time: picture.video.currentTime, playing: settings.show.playing, people, play: state, flash });
  studio.render(now);
  heat.place(hidden ? [] : studio.labels());

  // The proof script waits for this, and reads the speed from it.
  drawn++;
  root.dataset.fps = studio.stats.fps.toFixed(1);
  root.dataset.ms = studio.stats.ms.toFixed(1);
  root.dataset.ratio = studio.stats.pixelRatio.toFixed(2);
  const settled = settings.view.testPattern || picture.problem !== null || (picture.ready && !picture.video.seeking);
  root.dataset.state = `drawn ${drawn}, video ${picture.video.readyState}/${picture.video.networkState}${picture.video.seeking ? " seeking" : ""}`;
  if (drawn > 30 && settled) root.dataset.ready = "1";
}
requestAnimationFrame(frame);

function fromAddress(draft: Settings): void {
  const count = Number(params.get("count") ?? 2);
  if (count === 1 || count === 2 || count === 3) draft.projectors = withCount(draft.projectors, count, params.get("layout") === "side" ? "side" : "front");
  draft.conditions.time = params.get("time") ?? draft.conditions.time;
  draft.conditions.date = params.get("date") ?? draft.conditions.date;
  draft.conditions.canopyLamps = params.has("lamps");
  draft.view.exposure = params.get("exposure") === "camera" ? "camera" : "eye";
  draft.view.testPattern = params.has("test");
  draft.view.hideControls = params.has("hide");
  // A still picture, so two screenshots of the same settings match.
  draft.show.playing = !params.has("seek");
}
