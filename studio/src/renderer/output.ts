import "../ui/style.css";
import { cornerHandles } from "../ui/corners";
import { FULL_FRAME, roundCorners } from "./defaults";
import { liveMessage, onFrame, sendReport, type FrameMessage } from "./link";
import { Picture } from "./picture";
import { Store } from "./store";
import { Warp } from "./warp";

const params = new URLSearchParams(location.search);
const id = params.get("projector") ?? "";
const store = await Store.open(params.has("demo"));

const canvas = document.querySelector<HTMLCanvasElement>("#output")!;
const box = document.querySelector<HTMLElement>("#corners")!;
const help = document.querySelector<HTMLElement>("#help")!;
const picture = new Picture();
const warp = new Warp(canvas, (state) => {
  // The reset also emptied the canvases that the picture is drawn on.
  if (state === "back") picture.redraw();
  refillUntil = performance.now() + 1000;
  report(state);
});

const setup = () => store.current.projectors.find((p) => p.id === id) ?? (id ? undefined : store.current.projectors[0]);
let latest: FrameMessage | null = null;
let received = -Infinity;
let editing = false;
let stale = true;
/** For a moment after a graphics reset every frame is sent again, because the picture's own canvas also needs to recover. */
let refillUntil = -Infinity;

function report(state: "lost" | "back"): void {
  const mine = setup();
  if (mine) sendReport({ projectorId: mine.id, picture: state });
}
// Repeated, so a control window that opens or restarts in the meantime also hears it.
setInterval(() => { if (warp.lost) report("lost"); }, 2000);

const handles = cornerHandles({
  box,
  corners: setup()?.corners ?? FULL_FRAME,
  onChange(corners) {
    stale = true;
    store.change((draft) => {
      const mine = draft.projectors.find((p) => p.id === setup()?.id);
      if (mine) mine.corners = roundCorners(corners);
    });
  },
});

function edit(on: boolean): void {
  editing = on;
  handles.show(on);
  help.hidden = !on;
  // The app hides the pointer on outputs unless this is set.
  document.documentElement.dataset.pointer = on ? "show" : "hide";
  if (on) handles.select(0);
}
edit(params.has("edit"));

store.listen((settings, from) => {
  stale = true;
  picture.apply(settings);
  const mine = setup();
  if (mine && from === "outside") handles.set(mine.corners);
});
picture.apply(store.current);

onFrame((message) => {
  latest = message;
  received = performance.now();
  follow(message);
});

/** A busy computer can need longer for a jump than the show moves in that time. Without these it would jump for ever. */
let jumpStarted = -Infinity;
let jumpTook = 0;
picture.video.addEventListener("seeking", () => { jumpStarted = performance.now(); });
picture.video.addEventListener("seeked", () => { jumpTook = Math.min(3, (performance.now() - jumpStarted) / 1000); });

/** Keeps this window's video in step with the control window. Small gaps are closed by speed, so nobody sees a jump. */
function follow(message: FrameMessage): void {
  const { video } = picture;
  if (!picture.ready || !Number.isFinite(video.duration)) return;
  let gap = message.time - video.currentTime;
  if (gap > video.duration / 2) gap -= video.duration;
  if (gap < -video.duration / 2) gap += video.duration;
  if (!message.playing) {
    if (Math.abs(gap) > 0.02 && !video.seeking) video.currentTime = message.time;
    return;
  }
  if (Math.abs(gap) > 0.35) {
    if (!video.seeking && performance.now() - jumpStarted > 2000 + jumpTook * 1000) {
      // Land where the show will be once the jump is done.
      video.currentTime = (message.time + jumpTook) % video.duration;
    }
    video.playbackRate = 1;
  } else {
    video.playbackRate = Math.abs(gap) < 0.02 ? 1 : 1 + Math.max(-0.08, Math.min(0.08, gap * 0.6));
  }
}

window.addEventListener("keydown", (event) => {
  if (event.key.toLowerCase() === "c" && !event.ctrlKey && !event.metaKey) {
    edit(!editing);
  } else if (event.key.toLowerCase() === "t" && !event.ctrlKey && !event.metaKey) {
    store.change((draft) => { draft.view.testPattern = !draft.view.testPattern; });
  } else if (!editing || !handles.key(event)) {
    return;
  }
  event.preventDefault();
});

function frame(now: number): void {
  requestAnimationFrame(frame);
  const mine = setup();
  if (!mine) {
    help.hidden = false;
    help.textContent = "This projector is no longer in the settings. Close this window.";
    return;
  }
  warp.check();
  if (warp.lost) return;
  const east = mine.wall === "east";
  const drawn = picture.draw(
    store.current,
    { ...liveMessage(latest, received, performance.now()), timeMs: now },
    east,
  );
  const refill = performance.now() < refillUntil;
  if (drawn || refill) warp.upload(east ? picture.east : picture.front);
  if (drawn || refill || stale) warp.draw(mine);
  stale = false;
  document.documentElement.dataset.ready = "1";
}
window.addEventListener("resize", () => { stale = true; });
requestAnimationFrame(frame);
