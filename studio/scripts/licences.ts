// Collects the notices for everything the app ships into licences/, which electron-builder copies into every package.
// electron-builder adds Chromium's own LICENSES.chromium.html and Electron's licence beside the app.
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const modules = (path: string) => here(`../node_modules/${path}`);
const output = (name: string) => here(`../licences/${name}`);
const version = async (name: string) =>
  (JSON.parse(await readFile(modules(`${name}/package.json`), "utf8")) as { version: string }).version;

await rm(here("../licences"), { recursive: true, force: true });
await mkdir(here("../licences"), { recursive: true });
const files: [from: string, to: string][] = [
  ["electron/LICENSE", "Electron.txt"],
  ["three/LICENSE", "Three.js.txt"],
  ["@mediapipe/tasks-vision/LICENSE", "MediaPipe.txt"],
  // Lists the code inside MediaPipe's WebAssembly files, such as TensorFlow Lite.
  ["@mediapipe/tasks-vision/NOTICE", "MediaPipe-third-party.txt"],
  // The model uses the same licence text, Apache 2.0.
  ["@mediapipe/tasks-vision/LICENSE", "Pose-model.txt"],
];
for (const [from, to] of files) await copyFile(modules(from), output(to));

await writeFile(output("README.txt"), `StarSpace Studio includes this work by other people.

Electron ${await version("electron")}
  MIT licence. See Electron.txt.
  https://www.electronjs.org

Chromium, Node.js and FFmpeg, as part of Electron
  See LICENSES.chromium.html, in the app's own folder on Windows and Linux
  and in Contents/Resources on macOS.

Three.js ${await version("three")}
  MIT licence. See Three.js.txt.
  https://threejs.org

MediaPipe Tasks Vision ${await version("@mediapipe/tasks-vision")}
  Apache License 2.0. See MediaPipe.txt and MediaPipe-third-party.txt.
  https://github.com/google-ai-edge/mediapipe

BlazePose GHUM 3D, the "pose_landmarker_full" body tracking model by Google
  Apache License 2.0. See Pose-model.txt. The file is not changed.
  https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf

Building position and outline
  (c) OpenStreetMap contributors, Open Database License 1.0.
  https://www.openstreetmap.org/copyright
`);
console.log(`Wrote ${files.length + 1} licence files to ${here("../licences")}`);
