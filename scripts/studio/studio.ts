#!/usr/bin/env bun
// Reads and changes StarSpace Studio settings. See docs/studio/agent-control.md.
import { runCli } from "../../studio/electron/cli";

process.exitCode = await runCli(process.argv.slice(2), {
  out: (text) => console.log(text),
  error: (text) => console.error(text),
});
