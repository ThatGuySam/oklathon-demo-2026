import { fileURLToPath } from "node:url";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const result = await Bun.build({
  entrypoints: [here("../electron/main.ts"), here("../electron/preload.ts")],
  outdir: here("../dist-electron"),
  target: "node",
  // A sandboxed preload script cannot be an ES module.
  format: "cjs",
  external: ["electron"],
  naming: "[name].cjs",
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log(result.outputs.map((output) => output.path).join("\n"));
