# Bun and TypeScript Profile Instructions

- Read `package.json`, `tsconfig.json`, `biome.json`, and `.oxlintrc.json` before
  changing TypeScript or JavaScript.
- Prefer strict, straightforward TypeScript over clever type machinery.
- Validate untrusted inputs at boundaries and use `unknown` plus narrowing
  instead of `any`.
- Keep exported interfaces explicit about inputs, outputs, and failures.
- Isolate side effects at the edge and keep domain decisions in small,
  independently testable functions where practical.
- Prefer behavioral tests over mock-heavy tests. Never weaken a real test to
  make generated code pass.
- While iterating, run one test file with `bun test path/to/file.test.ts` or one
  case with `bun test -t "name"`. Record both in the `PROJECT.md` commands
  table.
- Run `bun run verify` after touched TypeScript, JavaScript, JSON, or CSS. It
  includes `knip`, which reports unused files, exports, and dependencies;
  remove what it finds instead of ignoring it.
- Add real `test` and `build` scripts when the project has those capabilities;
  never add a no-op script to satisfy a checklist.
- Install from the lockfile with `bun install --frozen-lockfile` after the
  lockfile has been established.
- Keep `[install].linker = "isolated"` and `globalStore = true` in the
  project-local `bunfig.toml` unless a documented compatibility problem
  requires a project-specific exception.
