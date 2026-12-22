#!/usr/bin/env bun
// Downloads the show video named in studio/data/media.json and checks its SHA-256 before using it.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

export interface Media {
  file: string;
  url: string | null;
  sha256: string | null;
  bytes: number | null;
}

export interface ReadyMedia extends Media {
  url: string;
  sha256: string;
}

export function checkMedia(media: Media): ReadyMedia {
  const { file, url, sha256 } = media;
  if (!url || !sha256) {
    throw new Error("studio/data/media.json has no url or sha256 yet. Fill them in from the GitHub release first.");
  }
  if (!url.startsWith("https://github.com/") || !url.includes("/releases/download/")) {
    throw new Error("The video url must be a GitHub release download.");
  }
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("sha256 must be 64 lower-case hex digits.");
  if (basename(file) !== file || !/^[\w.-]+\.(mp4|webm)$/.test(file)) throw new Error("file must be a plain video name.");
  return { ...media, url, sha256 };
}

async function sha256Of(path: string): Promise<string | null> {
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return hash.digest("hex");
}

async function main(): Promise<void> {
  const studio = fileURLToPath(new URL("../../studio/", import.meta.url));
  const data = JSON.parse(await readFile(join(studio, "data", "media.json"), "utf8")) as { video: Media };
  const media = checkMedia(data.video);
  const folder = join(studio, "public", "media");
  const target = join(folder, media.file);
  if ((await sha256Of(target)) === media.sha256) {
    console.log(`${media.file} is already here and its checksum matches.`);
    return;
  }

  await mkdir(folder, { recursive: true });
  const partial = `${target}.partial`;
  try {
    const response = await fetch(media.url);
    if (!response.ok || !response.body) throw new Error(`The download answered ${response.status}`);
    const hash = createHash("sha256");
    let bytes = 0;
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        bytes += chunk.length;
        done(null, chunk);
      },
    });
    const body = Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(body, measure, createWriteStream(partial));
    const found = hash.digest("hex");
    if (found !== media.sha256) throw new Error(`Wrong checksum.\nExpected ${media.sha256}\nFound    ${found}`);
    if (media.bytes !== null && bytes !== media.bytes) throw new Error(`Expected ${media.bytes} bytes, found ${bytes}`);
    await rename(partial, target);
    console.log(`Saved ${media.file}, ${bytes} bytes. The checksum matches.`);
  } finally {
    await rm(partial, { force: true });
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
