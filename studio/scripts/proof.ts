// Takes the proof screenshots from a finished build and prints the measured speed of each view.
// bun studio/scripts/proof.ts --dist studio/dist --out OUT_DIR --chrome /path/to/chromium [--software]
import { mkdir, rm } from "node:fs/promises";
import { join, normalize, resolve } from "node:path";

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

// 21 seconds is frame 630 of the Blender render, the whale's breach.
const night = "time=22:00&seek=21";
const shots: { name: string; page: string; keys?: string[]; wait?: number }[] = [
  { name: "01-one-1400", page: "index.html?demo&time=14:00&seek=21" },
  { name: "02-one-1930", page: "index.html?demo&time=19:30&seek=21" },
  { name: "03-one-2015", page: "index.html?demo&time=20:15&seek=21" },
  { name: "04-one-2200", page: `index.html?demo&${night}` },
  { name: "05-two-2200", page: `index.html?demo&${night}&count=2` },
  { name: "06-three-2200-corner", page: `index.html?demo&${night}&count=3&camera=corner` },
  { name: "07-projection-mode", page: `index.html?demo&${night}&count=2&hide` },
  { name: "08-canopy-lamps", page: `index.html?demo&${night}&lamps&camera=corner` },
  { name: "09-heat-lux", page: `index.html?demo&${night}&count=2&overlay=lux` },
  { name: "10-heat-contrast", page: `index.html?demo&${night}&count=2&overlay=contrast` },
  { name: "11-overview", page: `index.html?demo&${night}&count=3&camera=overview` },
  { name: "12-hide-question", page: `index.html?demo&${night}`, keys: ["h"] },
  { name: "13-dancer", page: "index.html?demo&time=22:00&count=2&dancer", wait: 4000 },
  { name: "14-output-corners", page: "output.html?demo&projector=projector-1&edit", keys: ["t", "1", ...Array(20).fill("Shift+ArrowRight"), ...Array(12).fill("Shift+ArrowDown"), "3", ...Array(25).fill("Shift+ArrowLeft"), ...Array(9).fill("Shift+ArrowUp")] },
];

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const file = normalize(join(dist, decodeURIComponent(new URL(request.url).pathname)));
    return file.startsWith(dist) ? new Response(Bun.file(file)) : new Response(null, { status: 404 });
  },
  error: () => new Response(null, { status: 404 }),
});

const browser = Bun.spawn([
  chrome, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1920,1080", "--hide-scrollbars",
  "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--mute-audio",
  ...(process.argv.includes("--software") ? ["--enable-unsafe-swiftshader"] : ["--use-angle=gl", "--ignore-gpu-blocklist"]), "about:blank",
], { stdout: "ignore", stderr: "pipe" });

/** Page errors since the last navigation. */
const errors: string[] = [];
let failed = false;
try {
  const endpoint = await browserAddress();
  const targets = (await (await fetch(`http://${new URL(endpoint).host}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.type === "page");
  if (!target) throw new Error("The browser has no page");
  const send = await connect(target.webSocketDebuggerUrl);
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  const run = async (expression: string): Promise<unknown> =>
    ((await send("Runtime.evaluate", { expression, awaitPromise: true })) as { result: { value?: unknown } }).result.value;

  console.log("Graphics:", await run(`(() => { const g = document.createElement("canvas").getContext("webgl2"); const e = g?.getExtension("WEBGL_debug_renderer_info"); return g ? g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER) : "no WebGL 2"; })()`));
  for (const shot of shots) {
    errors.length = 0;
    await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/${shot.page}` });
    const ready = await waitFor(() => run(`document.documentElement.dataset.ready === "1"`), 30_000);
    // Long enough for the speed reading, which covers two seconds.
    await Bun.sleep(shot.wait ?? 2500);
    for (const key of shot.keys ?? []) {
      const [last = key, shift] = key.split("+").reverse();
      await run(`window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(last)}, shiftKey: ${shift !== undefined}, bubbles: true, cancelable: true })); 0`);
    }
    await Bun.sleep(300);
    const speed = await run(`(({ fps, ms, ratio }) => fps ? fps + " fps, " + ms + " ms of script, scale " + ratio : "")(document.documentElement.dataset)`);
    const { data } = (await send("Page.captureScreenshot", { format: "png" })) as { data: string };
    await Bun.write(join(out, `${shot.name}.png`), Buffer.from(data, "base64"));
    if (!ready || errors.length > 0) failed = true;
    console.log(`${shot.name}: ${ready ? "ready" : "NOT READY"}. ${String(speed)}${errors.map((e) => `\n  ${e}`).join("")}`);
  }
} finally {
  browser.kill();
  await browser.exited;
  await server.stop(true);
  await rm(profile, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;

async function browserAddress(): Promise<string> {
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of browser.stderr) {
    text += decoder.decode(chunk, { stream: true });
    const found = /DevTools listening on (ws:\/\/\S+)/.exec(text);
    if (found?.[1]) return found[1];
  }
  throw new Error(`The browser did not start.\n${text}`);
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
