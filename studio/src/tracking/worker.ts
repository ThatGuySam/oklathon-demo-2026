import { PoseEngine, type FromWorker, type ToWorker } from "./engine";

let engine: PoseEngine | null = null;

// The page's TypeScript setup has no worker types, so describe the one call we need.
const scope: { postMessage(message: FromWorker): void } = self;

self.addEventListener("message", ({ data }: MessageEvent<ToWorker>) => {
  handle(data).then(
    (reply) => scope.postMessage(reply),
    (error: unknown) => scope.postMessage({ kind: "failed", message: error instanceof Error ? error.message : String(error) }),
  );
});

async function handle(message: ToWorker): Promise<FromWorker> {
  if (message.kind === "open") {
    engine = await PoseEngine.create(message.baseUrl, true);
    return { kind: "ready", delegate: engine.delegate };
  }
  try {
    if (!engine) throw new Error("The pose model is not open.");
    const started = performance.now();
    const poses = await engine.detect(message.frame, message.timeMs, message.mode, message.count);
    return { kind: "poses", poses, inferenceMs: performance.now() - started };
  } finally {
    message.frame.close();
  }
}
