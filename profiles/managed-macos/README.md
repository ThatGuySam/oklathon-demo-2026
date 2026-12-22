# Managed macOS Profile

- `Tease:` Machine rules, kept out of every project's core instructions.
- `Lede:` This profile adds agent guidance for working on Sam's managed Mac:
  leave his browser windows alone, and trust the host's Keychain-backed GitHub
  authentication over a sandboxed check.
- `Why it matters:`
  - These rules were in the core `AGENTS.md` and loaded in every project,
    including ones that never run on that machine.
  - Moving them here keeps the always-loaded file under its line budget.
- `Go deeper:`
  - The guidance is copied to `.starter/addenda/` when the profile is applied.
  - The `ui-browser` profile carries the browser rules for UI projects.

## Adds

- active agent guidance under `.starter/addenda/`

It adds no files, tools, or checks.
