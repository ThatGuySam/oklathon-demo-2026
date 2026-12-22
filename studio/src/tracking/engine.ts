import { PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Joint } from "../shared/types";

export type RunningMode = "VIDEO" | "IMAGE";
export type Delegate = "GPU" | "CPU";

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

const WORKER_START_MS = 20_000;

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
