import { PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Joint } from "../shared/types";

export type RunningMode = "VIDEO" | "IMAGE";
export type Delegate = "GPU" | "CPU";

/** MediaPipe reports usage to this address every minute and when it closes. The version in package.json has no switch for it. */
export const REPORT_URL = "https://odml.pa.googleapis.com/";

/** Answers those reports here, so nothing about a session leaves the computer, in the app or in a plain browser. */
export function blockReports(scope: { fetch: typeof fetch }): void {
  const send = scope.fetch;
  const guarded = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.startsWith(REPORT_URL) ? Promise.resolve(new Response("")) : send.call(scope, input, init);
  };
  scope.fetch = Object.assign(guarded, send);
}
let blocked = false;

/**
 * False without a graphics card. The browser then imitates one on the processor, which is slower than the model's own CPU path.
 * Throws without WebGL, because MediaPipe needs it to read pictures even when the model runs on the processor.
 */
function hasGraphics(): boolean {
  const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
  if (!gl) throw new Error("Body tracking needs WebGL 2, and this computer does not offer it. Update the graphics driver.");
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !/swiftshader|llvmpipe|software|basic render/i.test(name);
}

/** The pose model. Used by the worker, and by the page itself when a worker does not start. */
export class PoseEngine {
  private lastMs = 0;

  private constructor(
    private readonly landmarker: PoseLandmarker,
    readonly delegate: Delegate,
    private mode: RunningMode,
    private count: number,
  ) {}

  static async create(baseUrl: string, inWorker: boolean): Promise<PoseEngine> {
    if (!blocked) blockReports(globalThis);
    blocked = true;
    const base = baseUrl.replace(/\/$/, "");
    // A module worker has no importScripts, so it needs the ES module build of the loader.
    const name = inWorker ? "vision_wasm_module_internal" : "vision_wasm_internal";
    const files = { wasmLoaderPath: `${base}/wasm/${name}.js`, wasmBinaryPath: `${base}/wasm/${name}.wasm` };
    const open = (delegate: Delegate) => PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${base}/pose_landmarker.task`, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    if (!hasGraphics()) return new PoseEngine(await open("CPU"), "CPU", "VIDEO", 1);
    try {
      return new PoseEngine(await open("GPU"), "GPU", "VIDEO", 1);
    } catch {
      return new PoseEngine(await open("CPU"), "CPU", "VIDEO", 1);
    }
  }

  async detect(frame: ImageBitmap, timeMs: number, mode: RunningMode, count: number): Promise<Joint[][]> {
    if (mode !== this.mode || count !== this.count) {
      await this.landmarker.setOptions({ runningMode: mode, numPoses: count });
      this.mode = mode;
      this.count = count;
    }
    // Video mode rejects a timestamp that does not increase.
    this.lastMs = Math.max(this.lastMs + 1, Math.round(timeMs));
    const result = mode === "VIDEO" ? this.landmarker.detectForVideo(frame, this.lastMs) : this.landmarker.detect(frame);
    return result.landmarks.map((pose) => pose.map(({ x, y, z, visibility }) => ({ x, y, z, score: visibility ?? 0 })));
  }

  close(): void {
    this.landmarker.close();
  }
}

export type ToWorker =
  | { kind: "open"; baseUrl: string }
  | { kind: "detect"; frame: ImageBitmap; timeMs: number; mode: RunningMode; count: number };

export type FromWorker =
  | { kind: "ready"; delegate: Delegate }
  | { kind: "poses"; poses: Joint[][]; inferenceMs: number }
  | { kind: "failed"; message: string };

export interface Detection { poses: Joint[][]; inferenceMs: number }
export interface Detector {
  /** For the status line, for example "GPU, worker". */
  description: string;
  /** Takes ownership of the frame and frees it. */
  detect(frame: ImageBitmap, timeMs: number, mode: RunningMode, count: number): Promise<Detection>;
  close(): void;
}

/** A broken worker reports an error at once. This only covers a hang, and a slow computer can need 20 seconds. */
const WORKER_START_MS = 60_000;

export async function openDetector(baseUrl: string): Promise<Detector> {
  const absolute = new URL(baseUrl, document.baseURI).href;
  try {
    return await workerDetector(absolute);
  } catch {
    const engine = await PoseEngine.create(absolute, false);
    return {
      description: `${engine.delegate}, main thread`,
      async detect(frame, timeMs, mode, count) {
        const started = performance.now();
        try {
          const poses = await engine.detect(frame, timeMs, mode, count);
          return { poses, inferenceMs: performance.now() - started };
        } finally {
          frame.close();
        }
      },
      close: () => engine.close(),
    };
  }
}

function workerDetector(baseUrl: string): Promise<Detector> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let waiting: { resolve(value: Detection): void; reject(error: Error): void } | null = null;

  return new Promise((resolve, reject) => {
    const fail = (message: string) => {
      const error = new Error(message);
      waiting?.reject(error);
      waiting = null;
      reject(error);
    };
    const timer = setTimeout(() => { worker.terminate(); fail("The tracking worker did not start."); }, WORKER_START_MS);
    let ready = false;
    const failedEarly = (message: string) => {
      clearTimeout(timer);
      if (!ready) worker.terminate();
      fail(message);
    };
    worker.onerror = (event) => failedEarly(event.message || "The tracking worker failed.");
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      switch (data.kind) {
        case "ready":
          ready = true;
          clearTimeout(timer);
          resolve({
            description: `${data.delegate}, worker`,
            detect: (frame, timeMs, mode, count) => new Promise((done, failed) => {
              waiting = { resolve: done, reject: failed };
              worker.postMessage({ kind: "detect", frame, timeMs, mode, count } satisfies ToWorker, [frame]);
            }),
            close: () => { worker.terminate(); fail("Tracking stopped."); },
          });
          break;
        case "poses":
          waiting?.resolve(data);
          waiting = null;
          break;
        case "failed":
          failedEarly(data.message);
          break;
        default: {
          const _exhaustive: never = data;
          return _exhaustive;
        }
      }
    };
    worker.postMessage({ kind: "open", baseUrl } satisfies ToWorker);
  });
}
