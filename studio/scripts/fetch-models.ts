// Puts the pose model and MediaPipe's wasm files in public/tracking so the app works offline.
// Run with --pin once, after choosing the package version, to record SHA-256 values. Later runs must match them.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const here = dirname(fileURLToPath(import.meta.url));
const output = join(here, "../public/tracking");
const pinFile = join(here, "tracking-files.json");
const pinning = process.argv.includes("--pin");

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function parsePins(text: string): Map<string, string> {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null) throw new Error("tracking-files.json must hold an object.");
  return new Map(Object.entries(value).map(([name, hash]) => {
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`Bad SHA-256 for ${name}.`);
    return [name, hash];
  }));
}

/** The wasm comes from the installed package, so it always matches the JavaScript. */
async function readWasm(): Promise<Map<string, Uint8Array>> {
  const folder = join(dirname(fileURLToPath(import.meta.resolve("@mediapipe/tasks-vision"))), "wasm");
  const names = (await readdir(folder)).filter((name) => /^vision_wasm_.*\.(js|wasm)$/.test(name)).sort();
  return new Map(await Promise.all(names.map(async (name) => [`wasm/${name}`, await readFile(join(folder, name))] as const)));
}

async function readModel(expected: string | undefined): Promise<Uint8Array> {
  const saved = await readFile(join(output, "pose_landmarker.task")).catch(() => null);
  if (saved && expected && sha256(saved) === expected) return saved;
  const response = await fetch(MODEL_URL);
  if (!response.ok) throw new Error(`The model download failed: ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

const pins = parsePins(await readFile(pinFile, "utf8"));
if (pins.size === 0 && !pinning) throw new Error("No SHA-256 values are recorded yet. Run once with --pin and review tracking-files.json.");

const files = await readWasm();
files.set("pose_landmarker.task", await readModel(pins.get("pose_landmarker.task")));

if (pinning) {
  const hashes = Object.fromEntries([...files].map(([name, bytes]) => [name, sha256(bytes)]));
  await writeFile(pinFile, `${JSON.stringify(hashes, null, 2)}\n`);
} else {
  for (const name of pins.keys()) if (!files.has(name)) throw new Error(`Missing file: ${name}.`);
  for (const [name, bytes] of files) if (pins.get(name) !== sha256(bytes)) throw new Error(`Wrong SHA-256 for ${name}. Nothing was written.`);
}

await mkdir(join(output, "wasm"), { recursive: true });
for (const [name, bytes] of files) await writeFile(join(output, name), bytes);
process.stdout.write(`${pinning ? "Pinned" : "Checked"} ${files.size} files in ${output}\n`);
