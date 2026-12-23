import type { Joint, Person, TrackingSetup } from "../shared/types";
import { openDetector, type Detector } from "./engine";
import { bottomEdgeY, wallMapping } from "./geometry";
import { PeopleTracker } from "./people";
import { nextRegion, type Region } from "./place";

export { drawAvatar } from "./avatar";
export { autoWallCorners } from "./corners";
export { wallMapping } from "./geometry";

export interface TrackerStatus {
  state: "off" | "loading" | "searching" | "tracking" | "error";
  fps: number;
  message: string;
}

export interface TrackerOptions {
  setup: TrackingSetup;
  /** Folder that holds pose_landmarker.task and wasm/, for example "./tracking". */
  modelBaseUrl: string;
  onPeople(people: Person[]): void;
  onStatus(status: TrackerStatus): void;
}

export interface Tracker {
  start(source?: MediaStream | HTMLVideoElement): Promise<void>;
  stop(): void;
  update(setup: TrackingSetup): void;
  video: HTMLVideoElement;
}

/** Look for a few more people than we show, so passers-by are told apart from the person being followed. */
const EXTRA_PEOPLE = 2;
const STATUS_MS = 500;

/**
 * Privacy: each frame lives in memory for one detection and is then freed.
 * Only joint positions leave this module. Nothing is stored or sent, and nobody is identified.
 */
export function createTracker(options: TrackerOptions): Tracker {
  let setup = options.setup;
  let detector: Detector | null = null;
  let ownStream: MediaStream | null = null;
  /** Goes up on every start and stop, so work from an earlier run can tell it is out of date. */
  let run = 0;
  const people = new PeopleTracker();
  const ownVideo = document.createElement("video");
  ownVideo.muted = true;
  ownVideo.playsInline = true;

  const report = (state: TrackerStatus["state"], message: string, fps = 0) => options.onStatus({ state, fps, message });

  function release(): void {
    run++;
    detector?.close();
    detector = null;
    ownStream?.getTracks().forEach((track) => track.stop());
    ownStream = null;
    ownVideo.srcObject = null;
    people.reset();
  }

  const tracker: Tracker = {
    video: ownVideo,

    async start(source) {
      release();
      const current = run;
      report("loading", "Loading the body tracker.");
      try {
        if (source instanceof HTMLVideoElement) {
          tracker.video = source;
        } else {
          tracker.video = ownVideo;
          const stream = source ?? await openCamera(setup.cameraLabel);
          if (current !== run) {
            if (!source) stream.getTracks().forEach((track) => track.stop());
            return;
          }
          // A stream passed in belongs to the caller, so only stop the one we opened.
          if (!source) ownStream = stream;
          ownVideo.srcObject = stream;
        }
        await tracker.video.play();
        const opened = await openDetector(options.modelBaseUrl);
        if (current !== run) return opened.close();
        detector = opened;
        void loop(current, opened, tracker.video);
      } catch (error) {
        if (current !== run) return;
        release();
        report("error", explain(error));
      }
    },

    stop() {
      release();
      options.onPeople([]);
      report("off", "Tracking is off.");
    },

    update(next) {
      const previous = setup;
      setup = next;
      if (!next.enabled && previous.enabled) return tracker.stop();
      if (next.mode !== previous.mode) people.reset();
      if (ownStream && next.cameraLabel !== previous.cameraLabel) void tracker.start();
    },
  };

  async function loop(current: number, active: Detector, video: HTMLVideoElement): Promise<void> {
    const started = performance.now();
    let turn = 0, frames = 0, inference = 0, since = started, fps = 0, average = 0;
    try {
      while (true) {
        await nextFrame(video);
        if (current !== run) return;
        // An unplugged camera leaves its last frame on the video, which would look like a person standing still.
        const live = video.srcObject instanceof MediaStream ? video.srcObject.getVideoTracks()[0] : null;
        if (live?.readyState === "ended") throw new Error("The camera was disconnected.");
        if (video.videoWidth === 0 || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) continue;
        const now = performance.now();
        const aspect = video.videoWidth / video.videoHeight;
        const region = nextRegion(turn++, people.followed(), setup, aspect);
        const frame = await crop(video, region);
        // Crops move between frames, so they cannot use the model's own frame-to-frame tracking.
        const mode = setup.mode === "wall" ? "IMAGE" : "VIDEO";
        const found = await active.detect(frame, now - started, mode, Math.max(1, setup.maxPeople) + EXTRA_PEOPLE);
        if (current !== run) return;
        const seen = people.step(found.poses.map((pose) => uncrop(pose, region)), now, setup, aspect, region);
        options.onPeople(seen);

        frames++;
        inference += found.inferenceMs;
        const elapsed = performance.now() - since;
        if (frames === 1 || elapsed >= STATUS_MS) {
          fps = elapsed > 0 ? (frames * 1000) / elapsed : fps;
          average = inference / frames;
          const detail = `${active.description}, ${average.toFixed(0)} ms.`;
          if (seen.length > 0) report("tracking", `Following ${seen.length}. ${detail}`, fps);
          else report("searching", `${searchMessage(setup)} ${detail}`, fps);
          if (frames > 1) { frames = 0; inference = 0; since = performance.now(); }
        }
      }
    } catch (error) {
      if (current !== run) return;
      release();
      options.onPeople([]);
      report("error", explain(error));
    }
  }

  return tracker;
}

/** Resolves on the next new camera frame. The timer covers a paused video or a hidden window. */
function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      video.cancelVideoFrameCallback(request);
      resolve();
    };
    const timer = setTimeout(finish, 100);
    const request = video.requestVideoFrameCallback(finish);
  });
}

function crop(video: HTMLVideoElement, region: Region): Promise<ImageBitmap> {
  const { videoWidth: w, videoHeight: h } = video;
  return createImageBitmap(
    video,
    Math.floor(region.x * w), Math.floor(region.y * h),
    Math.max(1, Math.floor(region.width * w)), Math.max(1, Math.floor(region.height * h)),
  );
}

function uncrop(pose: Joint[], region: Region): Joint[] {
  return pose.map((joint) => ({
    x: region.x + joint.x * region.width,
    y: region.y + joint.y * region.height,
    z: joint.z * region.width,
    score: joint.score,
  }));
}

async function openCamera(label: string): Promise<MediaStream> {
  const video = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
  const first = await navigator.mediaDevices.getUserMedia({ video, audio: false });
  if (!label || first.getVideoTracks()[0]?.label === label) return first;
  // Camera names are hidden until permission is given, so the wanted camera can only be found now.
  const devices = await navigator.mediaDevices.enumerateDevices();
  first.getTracks().forEach((track) => track.stop());
  const wanted = devices.find((device) => device.kind === "videoinput" && device.label === label);
  if (!wanted) throw new Error(`The camera "${label}" was not found. Check the cable or choose another camera.`);
  return navigator.mediaDevices.getUserMedia({ video: { ...video, deviceId: { exact: wanted.deviceId } }, audio: false });
}

function searchMessage(setup: TrackingSetup): string {
  if (setup.mode === "elsewhere") return "Waiting for someone to enter.";
  if (!wallMapping(setup.wallCorners)) return "The wall corners are not valid. Set them again.";
  if (bottomEdgeY(setup.wallCorners, 0.5) > 0.95) return "The camera must also see the ground in front of the wall.";
  return "Waiting for someone in front of the wall.";
}

function explain(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError") return "Camera access was refused. Allow it in the system settings.";
  if (error instanceof DOMException && error.name === "NotFoundError") return "No camera was found.";
  if (error instanceof DOMException && error.name === "NotReadableError") return "Another app is using the camera.";
  return error instanceof Error ? error.message : "Tracking failed.";
}
