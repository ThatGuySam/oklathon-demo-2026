// Takes the proof screenshots from a finished build, prints the measured speed of each view, and compares the light the
// graphics card draws with the light module. Then it watches many frames in a row for flicker, and crashes the graphics
// process to see the pictures come back. Exits with 1 when a page or a check fails.
// bun studio/scripts/proof.ts --dist studio/dist --out OUT_DIR --chrome /path/to/chromium [--only TEXT] [--frames N] [--angle NAME] [--uncapped] [--software]
// --only takes part of a screenshot's name, or "flicker", "reset", "light" or "blend".
import { mkdir, rm } from "node:fs/promises";
import { join, normalize, resolve } from "node:path";
import { wallLux } from "../src/light";
import { pictureLight } from "../src/light/projector";
import { resolveSpec } from "../src/projectors";
import { FULL_FRAME, defaultSettings, withCount } from "../src/renderer/defaults";
import { paddedSlice } from "../src/scene/optics";
import type { Wall } from "../src/shared/types";

const flag = (name: string): string | undefined => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const dist = resolve(flag("dist") ?? "studio/dist");
const out = resolve(flag("out") ?? "proof");
const chrome = flag("chrome");
if (!chrome) throw new Error("Give the browser with --chrome");
const profile = join(out, "chrome-profile");
await mkdir(profile, { recursive: true });

interface Shot {
  name: string; page: string; wait?: number; size?: [number, number];
  /** Real key presses, sent through the browser. "mouse" moves the pointer around instead. */
  keys?: string[];
  /** Runs in the page after the keys. A string it returns is printed. */
  then?: string;
}
// 21 seconds is frame 630 of the Blender render, the whale's breach.
const at = (time: string, more = "") => `index.html?demo&time=${time}&seek=21${more}`;
const many = (key: string, times: number): string[] => Array(times).fill(key);
/** Opens every fold in the panel, scrolls to a heading, and reports anything cut off or too small to press. */
const inspect = (heading: string) => `(() => {
  document.querySelectorAll(".panel details").forEach((d) => { d.open = true; });
  const panel = document.querySelector(".panel"), top = [...panel.querySelectorAll("h2")].find((e) => e.textContent === ${JSON.stringify(heading)});
  panel.scrollTop += top.getBoundingClientRect().top - document.querySelector(".status").getBoundingClientRect().bottom - 8;
  const bad = [];
  if (panel.scrollWidth > panel.clientWidth) bad.push("panel scrolls sideways");
  for (const e of document.querySelectorAll("button, input, select, label, p, dd, h1, h2, h3, legend, summary, .segments span, .mark")) {
    const r = e.getBoundingClientRect();
    if (r.width === 0 || getComputedStyle(e).clipPath !== "none") continue;
    const name = (e.textContent || e.dataset.key || e.type || e.tagName).slice(0, 40);
    if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && !["SELECT", "INPUT"].includes(e.tagName) && getComputedStyle(e).display !== "inline") bad.push("cut off: " + name);
    if (r.right > innerWidth + 1 || r.left < -1) bad.push("off screen: " + name);
  }
  const boxes = [...document.querySelectorAll(".stage-top .views button, .stage-tools > *, .day, .legend:not([hidden]), .mark")].map((e) => [e.className || e.textContent, e.getBoundingClientRect(), e]);
  for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) {
    const [a, p, x] = boxes[i], [b, q, y] = boxes[j];
    if (x.contains(y) || y.contains(x) || !p.width || !q.width) continue;
    if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) bad.push("overlap: " + a + " / " + b);
  }
  return bad.length ? "PROBLEM " + bad.join("; ") : "nothing cut off or overlapping";
})()`;
const controls = `getComputedStyle(document.querySelector("#side")).display === "none" && getComputedStyle(document.querySelector(".day")).display === "none" ? "controls hidden" : "controls showing"`;

/** Works the picker the way a person would, and reports what the panel then says. */
const tryPicker = `(async () => {
  const find = (key) => document.querySelector('[data-key="' + key + '"]'), said = [], pause = () => new Promise((r) => setTimeout(r, 250));
  const note = async (what) => { await pause(); said.push("\\n    " + what + ": " + [...document.querySelectorAll(".verdict")].map((v) => v.innerText.replace(/\\s+/g, " ")).join(" | ") + [...document.querySelectorAll(".problems li")].map((e) => " [" + e.textContent + "]").join("")); };
  const type = (key, value) => { const e = find(key); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); };
  await note("two, as opened");
  for (const n of ["1", "3", "2"]) {
    find("count." + n).click(); await note("count " + n + ", " + document.querySelectorAll(".card").length + " cards");
    if (n === "3") { find("layout.side").click(); await note("two front, one side"); }
  }
  const model = find("projector-1.spec");
  said.push("\\n    models to choose from: " + (model.options.length - 1) + " and " + model.options[model.options.length - 1].text);
  let odd = 0;
  for (const value of [...model.options].map((o) => o.value)) { const e = find("projector-1.spec"); e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); await pause(); if (!document.querySelector(".verdict")) odd++; }
  said.push("\\n    models that broke the result: " + odd);
  find("count.1").click(); await pause();
  await note("one, custom");
  for (const [key, value] of [["lumens", 60000], ["width", 3840], ["height", 2400], ["contrast", 5000], ["throwMin", 0.8], ["throwMax", 3], ["shiftV", 0.6], ["shiftH", 0.3], ["loss", 0.9]]) type("projector-1." + key, value);
  await note("after typing 60,000 lm, 3840 x 2400, 5000:1, throw 0.8 to 3, shift, 90% light");
  said.push("\\n    heading: " + find("projector-1.values").textContent + ", zoom range " + find("projector-1.throw").min + " to " + find("projector-1.throw").max);
  type("projector-1.throwMin", 9); await note("shortest throw above longest");
  type("projector-1.throwMin", 0.8); await note("mended");
  document.querySelectorAll(".panel details")[0].open = true;
  return said.join("");
})()`;

/** Puts the panel in states that once gave a wrong or missing message, and reads what it says now. */
const checkWords = `(async () => {
  const find = (key) => document.querySelector('[data-key="' + key + '"]'), pause = () => new Promise((r) => setTimeout(r, 300)), bad = [];
  const type = async (key, value) => { const e = find(key); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); await pause(); };
  const says = (where, wanted, not) => {
    const text = document.querySelector(where).innerText.replace(/\\s+/g, " ");
    if (!text.includes(wanted) || (not && text.includes(not))) bad.push("wanted '" + wanted + "' in: " + text);
  };
  document.querySelectorAll(".panel details").forEach((d) => { d.open = true; });
  find("projector-2.enabled").click(); await pause();
  says(".result", "The right half of the wall has no picture."); says(".result", "Partly dark");
  find("projector-1.enabled").click(); await pause();
  says(".result", "Every projector is off.");
  find("projector-1.enabled").click(); await pause();
  await type("projector-1.throwMin", 9);
  says(".result", "Projector 1 is on but cannot be used. The shortest throw ratio (9) is larger than the longest", "Every projector is off");
  await type("projector-1.throwMin", 1.67);
  find("projector-2.enabled").click(); await pause();
  await type("projector-2.lumens", 3000);
  says(".result", "The picture is faintest on the right half of the wall");
  await type("projector-2.lumens", 500000);
  const box = find("projector-2.lumens").closest(".field").querySelector(".field-problem");
  if (box.hidden || box.innerText !== "Use a number from 1 to 200,000. Still using 3,000.") bad.push("range message: " + box.innerText);
  await type("projector-2.lumens", 20000);
  if (!box.hidden) bad.push("the range message stayed");
  await type("projector-2.width", 1920.5);
  if (!/whole number from 320 to 16,384/.test(find("projector-2.width").closest(".field").innerText)) bad.push("no message for half a pixel");
  find("lamps").click(); await pause();
  says(".result", "Turn off the canopy lamps first.");
  find("mode.wall").click(); await pause(); find("mark").click(); await pause();
  says(".notice", "Turn on the camera first.");
  return bad.length ? "PROBLEM " + bad.join("; ") : "every message is right";
})()`;

const everything: Shot[] = [
  ...["14:00", "18:00", "19:30", "20:15", "20:45", "22:00"].map((time, i): Shot => ({ name: `0${i + 1}-two-${time.replace(":", "")}`, page: at(time) })),
  { name: "07-one-2200", page: at("22:00", "&count=1") },
  { name: "08-three-2200-front", page: at("22:00", "&count=3") },
  { name: "08-three-2200-corner", page: at("22:00", "&count=3&layout=side&camera=corner") },
  { name: "09-three-2200-overview", page: at("22:00", "&count=3&camera=overview&beams") },
  { name: "09-three-2200-overview-side", page: at("22:00", "&count=3&layout=side&camera=overview&beams") },
  { name: "10-canopy-lamps", page: at("22:00", "&lamps&camera=corner") },
  { name: "11-heat-lux", page: at("22:00", "&overlay=lux") },
  { name: "12-heat-contrast", page: at("22:00", "&overlay=contrast") },
  { name: "13-hide-question", page: at("22:00"), keys: ["h"] },
  { name: "14-projection-mode", page: at("22:00"), keys: ["h", "Enter", "mouse"], then: controls },
  { name: "15-controls-back", page: at("22:00"), keys: ["h", "Enter", "mouse", "h"], then: controls },
  ...[0, 1, 2, 3].map((i): Shot => ({ name: `16-dancer-${i}`, page: "index.html?demo&time=22:00&dancer&hide", wait: 4000 + i * 350 })),
  { name: "17-dancer-far", page: "index.html?demo&time=22:00&dancer&hide&camera=far", wait: 5500 },
  { name: "18-output-corners", page: "output.html?demo&projector=projector-1&edit", keys: ["t", "1", ...many("Shift+ArrowRight", 20), ...many("Shift+ArrowDown", 12), "3", ...many("Shift+ArrowLeft", 25), ...many("Shift+ArrowUp", 9)] },
  { name: "19-output-soft-edge", page: "output.html?demo&projector=projector-1" },
  ...([[1280, 720], [1920, 1080]] as const).flatMap(([w, h]) => ["Projectors", "Day and light", "Show", "Screens", "People"].map((heading, i): Shot => (
    { name: `2${i}-panel-${h}-${heading.toLowerCase().split(" ")[0]}`, page: at("20:15", i === 0 ? "&count=3" : ""), size: [w, h], wait: 600, then: inspect(heading) }))),
  { name: "25-panel-720-top", page: at("22:00", "&count=3"), size: [1280, 720], keys: many("Tab", 9), then: `(() => { const e = document.activeElement; return "focus on " + (e.textContent || e.dataset.key) + ", outline " + getComputedStyle(e.type === "radio" ? e.nextElementSibling : e).outlineWidth; })()` },
  { name: "27-custom-values", page: at("22:00"), then: tryPicker },
  { name: "28-panel-words", page: at("22:00"), then: checkWords },
  { name: "26-camera-exposure-2015", page: at("20:15", "&exposure=camera") },
];
const wanted = (name: string): boolean => name.includes(flag("only") ?? "");
const shots = everything.filter((s) => wanted(s.name));
/** Single screenshots miss a fault that shows in one frame out of ten, so this many frames in a row are compared. */
const FRAMES = Number(flag("frames") ?? 600);

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const file = normalize(join(dist, decodeURIComponent(new URL(request.url).pathname)));
    return file.startsWith(dist) ? serve(file, request.headers.get("range")) : new Response(null, { status: 404 });
  },
  error: () => new Response(null, { status: 404 }),
});

const browser = Bun.spawn([
  chrome, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1920,1080", "--hide-scrollbars",
  "--autoplay-policy=no-user-gesture-required", "--no-first-run",
  // An extension that opens its own tab puts this one in the background, where a page stops drawing.
  "--disable-extensions", "--disable-features=BackForwardCache", "--mute-audio",
  ...(process.argv.includes("--software") ? ["--enable-unsafe-swiftshader"] : [`--use-angle=${flag("angle") ?? "gl"}`, "--ignore-gpu-blocklist"]),
  // Shows how much speed is to spare. Without it the browser stops at the screen's 60 a second.
  ...(process.argv.includes("--uncapped") ? ["--disable-frame-rate-limit", "--disable-gpu-vsync"] : []), "about:blank",
], { stdout: "ignore", stderr: "pipe" });

/** Seeking in the video needs byte ranges. */
function serve(path: string, range: string | null): Response {
  const file = Bun.file(path), found = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
  if (!found) return new Response(file, { headers: { "accept-ranges": "bytes" } });
  // Short pieces, so a page that has gone never holds a connection open.
  const from = Number(found[1]), to = Math.min(file.size - 1, found[2] ? Number(found[2]) : Infinity, from + 4_000_000);
  return new Response(file.slice(from, to + 1), { status: 206, headers: { "accept-ranges": "bytes", "content-type": file.type, "content-range": `bytes ${from}-${to}/${file.size}` } });
}

// A cancelled run must not leave the browser behind.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => { browser.kill(); process.exit(1); });

/** Page errors since the last navigation. */
const errors: string[] = [];
let failed = false;
try {
  const endpoint = await browserAddress();
  const targets = (await (await fetch(`http://${new URL(endpoint).host}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.type === "page" && !t.url.startsWith("chrome"));
  if (!target) throw new Error("The browser has no page");
  const send = await connect(target.webSocketDebuggerUrl);
  await send("Page.enable");
  await send("Runtime.enable");
  const run = async (expression: string): Promise<unknown> => {
    const { result, exceptionDetails } = (await send("Runtime.evaluate", { expression, awaitPromise: true })) as { result: { value?: unknown; description?: string }; exceptionDetails?: object };
    if (exceptionDetails) errors.push(`The check itself failed: ${result.description ?? "unknown error"}`);
    return result.value;
  };

  console.log("Graphics:", await run(`(() => { const g = document.createElement("canvas").getContext("webgl2"); const e = g?.getExtension("WEBGL_debug_renderer_info"); return g ? g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER) : "no WebGL 2"; })()`));
  for (const shot of shots) {
    errors.length = 0;
    await send("Page.bringToFront");
    const [width, height] = shot.size ?? [1920, 1080];
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/${shot.page}` });
    const ready = await waitFor(() => run(`document.documentElement?.dataset.ready === "1"`), 30_000);
    // Long enough for the speed reading, which covers two seconds.
    await Bun.sleep(shot.wait ?? 2500);
    for (const key of shot.keys ?? []) {
      if (key === "mouse") {
        for (let i = 0; i < 20; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 200 + i * 60, y: 200 + i * 30 });
        continue;
      }
      const [last = key, shift] = key.split("+").reverse();
      const codes: Record<string, number> = { Tab: 9, Enter: 13, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
      const stroke = {
        key: last, code: codes[last] ? last : /\d/.test(last) ? `Digit${last}` : `Key${last.toUpperCase()}`, modifiers: shift ? 8 : 0,
        windowsVirtualKeyCode: codes[last] ?? last.toUpperCase().charCodeAt(0), ...(last === "Enter" ? { text: "\r" } : last.length === 1 ? { text: last } : {}),
      };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...stroke });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...stroke });
      await Bun.sleep(30);
    }
    const said = shot.then ? await run(shot.then) : undefined;
    await Bun.sleep(300);
    const speed = await run(`(({ fps, ms, ratio }) => fps ? fps + " fps, " + ms + " ms of script, scale " + ratio : "")(document.documentElement.dataset)`);
    const { data } = (await send("Page.captureScreenshot", { format: "png" })) as { data: string };
    await Bun.write(join(out, `${shot.name}.png`), Buffer.from(data, "base64"));
    if (typeof said === "string") {
      if (said.startsWith("PROBLEM")) failed = true;
      console.log(`${shot.name}: ${said}`);
    }
    if (!ready || errors.length > 0) failed = true;
    console.log(`${shot.name}: ${ready ? "ready" : `NOT READY, ${String(await run("document.documentElement.dataset.state"))}`}. ${String(speed)}${errors.map((e) => `\n  ${e}`).join("")}`);
  }
  if (wanted("light")) await compareLight();
  if (wanted("blend")) await compareBlend();
  if (wanted("flicker")) for (const count of [1, 2, 3]) await watchFrames(count);
  // Last, because a browser that has lost its graphics process may stay slower.
  if (wanted("reset")) await crashGraphics(endpoint);

  /** Compares every frame of a still view with the usual one. On some graphics drivers whole walls went missing now and then. */
  async function watchFrames(count: number): Promise<void> {
    await send("Page.bringToFront");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/index.html?demo&test&time=22:00&count=${count}` });
    if (!(await waitFor(() => run(`document.documentElement?.dataset.ready === "1"`), 30_000))) { failed = true; return; }
    // The view may lower its sharpness on a slow card. Let that settle first.
    await Bun.sleep(3000);
    const seen = JSON.parse(String(await run(`(async (wanted) => {
      const from = document.querySelector("#scene"), to = document.createElement("canvas");
      to.width = 160; to.height = 100;
      const pen = to.getContext("2d", { willReadFrequently: true }), frames = [], numbers = [];
      await new Promise((done) => {
        const look = () => {
          // Runs after the page has drawn, in the same frame.
          pen.drawImage(from, 0, 0, to.width, to.height);
          frames.push(pen.getImageData(0, 0, to.width, to.height).data);
          numbers.push(Number(/\\d+/.exec(document.documentElement.dataset.state)[0]));
          if (frames.length < wanted) requestAnimationFrame(look); else done();
        };
        requestAnimationFrame(look);
      });
      const sample = Array.from({ length: 15 }, (_, i) => frames[Math.floor((i + 0.5) * frames.length / 15)]);
      const usual = frames[0].map((_, i) => sample.map((f) => f[i]).sort((a, b) => a - b)[7]);
      const share = frames.map((f) => { let n = 0; for (let i = 0; i < f.length; i += 4) if ([0, 1, 2].some((k) => Math.abs(f[i + k] - usual[i + k]) > 10)) n++; return n / (f.length / 4); });
      return JSON.stringify({ frames: frames.length, skipped: numbers.slice(1).filter((n, i) => n !== numbers[i] + 1).length, wrong: share.filter((s) => s > 0.005).length, worst: Math.max(...share), fps: document.documentElement.dataset.fps });
    })(${FRAMES})`))) as { frames: number; skipped: number; wrong: number; worst: number; fps: string };
    if (seen.wrong > 0 || seen.skipped > 0) failed = true;
    console.log(`flicker, ${count} projector${count > 1 ? "s" : ""}: ${seen.wrong} wrong of ${seen.frames} frames in a row, ${seen.skipped} skipped, worst frame differs in ${(100 * seen.worst).toFixed(2)}% of the view, ${seen.fps} fps`);
  }

  /** Loses the graphics card in three ways, with the control page open beside an output, and checks that both draw again. */
  async function crashGraphics(address: string): Promise<void> {
    const base = `http://127.0.0.1:${server.port}`, host = new URL(address).host;
    const settings = defaultSettings();
    settings.view.testPattern = true;
    await send("Page.navigate", { url: `${base}/output.html` });
    await waitFor(() => run(`document.documentElement?.dataset.ready === "1"`), 30_000);
    await run(`localStorage.setItem("starspace-studio-settings", ${JSON.stringify(JSON.stringify(settings))})`);
    await send("Page.navigate", { url: `${base}/index.html` });
    const started = await waitFor(() => run(`document.documentElement?.dataset.ready === "1"`), 30_000);
    await run(`window.said = []; new MutationObserver(() => { const t = document.querySelector(".notice").innerText.replace(/\\s+/g, " "); if (said.at(-1) !== t) said.push(t); }).observe(document.querySelector(".notice"), { childList: true, characterData: true, subtree: true, attributes: true }); 0`);
    const opened = (await (await fetch(`http://${host}/json/new?${encodeURIComponent(`${base}/output.html?projector=projector-1`)}`, { method: "PUT" })).json()) as { webSocketDebuggerUrl: string };
    const output = await connect(opened.webSocketDebuggerUrl), whole = await connect(address);
    await output("Page.enable");
    const ask = async (expression: string): Promise<unknown> => ((await output("Runtime.evaluate", { expression, awaitPromise: true })) as { result: { value?: unknown } }).result.value;
    // A new small canvas each time, because the crash also empties canvases that already exist.
    const lit = (canvas: string) => `(() => { const to = document.createElement("canvas"); to.width = 480; to.height = 270; const pen = to.getContext("2d", { willReadFrequently: true }); pen.drawImage(document.querySelector("${canvas}"), 0, 0, 480, 270); const { data } = pen.getImageData(0, 0, 480, 270); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 30) n++; return n / (data.length / 4); })()`;
    const picture = async (send_: typeof send, name: string) => Bun.write(join(out, `${name}.png`), Buffer.from(((await send_("Page.captureScreenshot", { format: "png" })) as { data: string }).data, "base64"));
    const ready = started && await waitFor(() => ask(`document.documentElement?.dataset.ready === "1"`), 30_000);
    await output("Page.bringToFront");
    await Bun.sleep(1000);
    const before = Number(await ask(lit("#output")));
    await picture(output, "30-output-before-reset");
    const ways: [string, () => Promise<unknown>][] = [
      ["graphics process killed", () => whole("Browser.crashGpuProcess").catch(() => undefined)],
      ["context lost and given back", () => ask(`(() => { const e = document.querySelector("#output").getContext("webgl2").getExtension("WEBGL_lose_context"); e.loseContext(); setTimeout(() => e.restoreContext(), 500); })()`)],
      ["context lost for good", () => ask(`document.querySelector("#output").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()`)],
    ];
    for (const [name, lose] of ways) {
      await lose();
      await Bun.sleep(9000);
      const after = Number(await ask(lit("#output")));
      const good = ready && before > 0.02 && Math.abs(after - before) < 0.02;
      if (!good) failed = true;
      console.log(`reset, ${name}: output lit in ${(100 * before).toFixed(1)}% before and ${(100 * after).toFixed(1)}% after. ${good ? "The picture came back" : "PROBLEM, the picture did not come back"}`);
      await picture(output, `31-output-after-${name.replaceAll(" ", "-")}`);
    }
    const said = JSON.parse(String(await run("JSON.stringify(window.said)"))) as string[];
    if (!said.some((text) => /Projector 1/.test(text))) failed = true;
    console.log(`reset, the control window said: ${said.filter(Boolean).join(" / ") || "PROBLEM, nothing"}`);
    await send("Page.bringToFront");
    await Bun.sleep(3000);
    // The 3D view can only be read in the frame that drew it.
    const view = Number(await run(`new Promise((done) => requestAnimationFrame(() => done(${lit("#scene").replace(/;$/, "")})))`));
    if (!(view > 0.5)) failed = true;
    console.log(`reset, the control view is lit in ${(100 * view).toFixed(1)}%`);
    await picture(send, "32-control-after-reset");
    await run("localStorage.clear()");
  }

  /** Reads two real output windows and one that covers the whole wall. Where the two overlap, their light must add up to it. */
  async function compareBlend(): Promise<void> {
    const first = 0.45, last = 0.55, steps = 20;
    const light = async (count: 1 | 2, index: number): Promise<number[]> => {
      const settings = defaultSettings();
      settings.view.testPattern = true;
      settings.projectors = withCount(settings.projectors, count).map((p) => ({ ...p, corners: FULL_FRAME }));
      const { id, slice, overlap } = settings.projectors[index]!;
      await run(`localStorage.setItem("starspace-studio-settings", ${JSON.stringify(JSON.stringify(settings))})`);
      await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/output.html?projector=${id}` });
      if (!(await waitFor(() => run(`document.documentElement?.dataset.ready === "1"`), 30_000))) throw new Error("The output did not start");
      await Bun.sleep(300);
      const columns = JSON.parse(String(await run(`(() => {
        const from = document.querySelector("#output"), to = document.createElement("canvas");
        to.width = from.width; to.height = from.height;
        const pen = to.getContext("2d"); pen.drawImage(from, 0, 0);
        const { data } = pen.getImageData(0, 0, to.width, to.height), sums = Array(to.width).fill(0);
        for (let i = 0; i < data.length; i += 4) sums[(i / 4) % to.width] += [0, 1, 2].reduce((s, k) => s + (data[i + k] / 255) ** 2.2, 0);
        return JSON.stringify(sums.map((s) => s / to.height));
      })()`))) as number[];
      const [from, to] = paddedSlice({ slice, overlap });
      return Array.from({ length: steps }, (_, i) => {
        const at = (k: number) => Math.round(((first + ((last - first) * k) / steps - from) / (to - from)) * columns.length);
        const part = columns.slice(Math.max(0, at(i)), at(i + 1));
        return part.reduce((s, v) => s + v, 0) / part.length;
      });
    };
    const left = await light(2, 0), right = await light(2, 1), whole = await light(1, 0);
    const sums = whole.map((w, i) => (left[i]! + right[i]!) / w);
    console.log(`Soft edge, two outputs added together against one. 1.00 is perfect: ${sums.map((s) => s.toFixed(2)).join(" ")}`);
    console.log(`  left alone: ${left.map((v, i) => (v / whole[i]!).toFixed(2)).join(" ")}`);
    await run("localStorage.clear()");
  }

  /** The average light on the drawn walls against src/light, hour by hour. The card also draws stem and canopy shadows. */
  async function compareLight(): Promise<void> {
    console.log("time   wall   light module   drawn    ratio | projector white: light module   drawn");
    for (const time of ["14:00", "18:00", "19:30", "20:15", "20:45", "22:00"]) {
      await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/${at(time, "&count=3&layout=side")}` });
      if (!(await waitFor(() => run(`document.documentElement?.dataset.ready === "1"`), 30_000))) { failed = true; continue; }
      const drawn = JSON.parse(String(await run(`JSON.stringify({ front: measure("front"), east: measure("east") })`))) as Record<Wall, { ambient: number; white: number }>;
      const settings = defaultSettings();
      settings.conditions.time = time;
      const list = withCount(settings.projectors, 3, "side").map((setup) => ({ setup, spec: resolveSpec(setup) }));
      for (const wall of ["front", "east"] as const) {
        const said = wallLux(settings.conditions, wall).total, white = pictureLight(wall, list).white;
        const show = (n: number) => n.toPrecision(4).padStart(9);
        console.log(`${time}  ${wall.padEnd(5)}  ${show(said)}  ${show(drawn[wall].ambient)}    ${(drawn[wall].ambient / said).toFixed(2)}  | ${show(white)}  ${show(drawn[wall].white)}`);
      }
    }
  }
} finally {
  browser.kill();
  await browser.exited;
  await server.stop(true);
  await rm(profile, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;

function browserAddress(): Promise<string> {
  return new Promise((done, fail) => {
    void (async () => {
      let text = "";
      const decoder = new TextDecoder();
      // Read to the end. The browser stops drawing when nobody empties its log and the pipe fills up.
      for await (const chunk of browser.stderr) {
        text = (text + decoder.decode(chunk, { stream: true })).slice(-20_000);
        const found = /DevTools listening on (ws:\/\/\S+)/.exec(text);
        if (found?.[1]) done(found[1]);
      }
      await Bun.write(join(out, "browser.log"), text);
      fail(new Error(`The browser did not start.\n${text}`));
    })();
  });
}

async function waitFor(test: () => Promise<unknown>, ms: number): Promise<boolean> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (await test()) return true;
    await Bun.sleep(100);
  }
  return false;
}

async function connect(address: string): Promise<(method: string, params?: object) => Promise<unknown>> {
  const socket = new WebSocket(address);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  let id = 0;
  const waiting = new Map<number, { done(value: unknown): void; fail(error: Error): void }>();
  socket.onmessage = (event) => {
    const reply = JSON.parse(String(event.data)) as {
      id?: number; result?: unknown; error?: { message: string }; method?: string;
      params?: { type?: string; args?: { value?: unknown; description?: string }[]; exceptionDetails?: { text: string; exception?: { description?: string } } };
    };
    if (reply.method === "Runtime.exceptionThrown") {
      errors.push(reply.params?.exceptionDetails?.exception?.description ?? reply.params?.exceptionDetails?.text ?? "Unknown error");
    }
    if (reply.method === "Runtime.consoleAPICalled" && reply.params?.type === "error") {
      errors.push((reply.params.args ?? []).map((a) => String(a.value ?? a.description)).join(" "));
    }
    const caller = reply.id === undefined ? undefined : waiting.get(reply.id);
    if (!caller || reply.id === undefined) return;
    waiting.delete(reply.id);
    if (reply.error) caller.fail(new Error(reply.error.message));
    else caller.done(reply.result);
  };
  return (method, params = {}) => new Promise((done, fail) => {
    waiting.set(++id, { done, fail });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
