import { protocol } from "electron";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { Readable } from "node:stream";
import { pageFile, parseRange, urlToPath } from "./media-url";

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  // The pose model is WebAssembly. No other code generation is allowed.
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: mediastream:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

/** Serves the built pages, plus only those outside videos that `mayPlay` accepts. */
export function serveApp(root: string, mayPlay: (path: string) => boolean): void {
  protocol.handle("app", async (request) => {
    const refuse = (status: number) => new Response(null, { status });
    if (new URL(request.url).host !== "studio") return refuse(404);
    if (request.method !== "GET" && request.method !== "HEAD") return refuse(405);

    const outside = urlToPath(request.url);
    if (outside !== null && !mayPlay(outside)) return refuse(403);
    const file = outside ?? pageFile(request.url, root);
    if (file === null) return refuse(404);

    let size: number;
    try {
      const info = await stat(file);
      if (!info.isFile()) return refuse(404);
      size = info.size;
    } catch {
      return refuse(404);
    }

    const headers = new Headers({
      "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Security-Policy": CONTENT_SECURITY_POLICY,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
    });
    const range = parseRange(request.headers.get("range"), size);
    if (range === "bad") {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    headers.set("Content-Length", String(range ? range.end - range.start + 1 : size));
    const status = range ? 206 : 200;
    if (request.method === "HEAD" || size === 0) return new Response(null, { status, headers });
    const stream = Readable.toWeb(createReadStream(file, range ?? {}));
    return new Response(stream as unknown as ReadableStream<Uint8Array>, { status, headers });
  });
}
