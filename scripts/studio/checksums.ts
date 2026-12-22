#!/usr/bin/env bun
// Writes SHA256SUMS for the StarSpace-Studio packages in a folder. Check it later with: sha256sum -c SHA256SUMS
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const folder = process.argv[2];
if (!folder) {
  console.error("Usage: checksums.ts FOLDER");
  process.exit(2);
}
const names = (await readdir(folder)).filter((name) => /^StarSpace-Studio-.+\.(exe|zip|AppImage|tar\.gz)$/.test(name)).sort();
if (names.length === 0) {
  console.error(`No packages in ${folder}`);
  process.exit(1);
}
let text = "";
for (const name of names) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(join(folder, name))) hash.update(chunk as Buffer);
  text += `${hash.digest("hex")}  ${name}\n`;
}
await writeFile(join(folder, "SHA256SUMS"), text);
console.log(text.trimEnd());
