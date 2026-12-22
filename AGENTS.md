# Repository Agent Instructions

## Start here

- Read `PROJECT.md` before planning or changing the project. It is the
  operational contract; the README is the human entrypoint. Keep both accurate.
- Read the nearest scoped `AGENTS.md` before touching a subdirectory, and every
  active profile instruction under `.starter/addenda/`.
- If required context is absent, record the unknown instead of guessing.
- Project-specific rules override starter and profile rules. Surface material
  conflicts instead of silently choosing.

## External action authority

- Inspection, audit, explanation, diagnosis, and review are read-only unless
  the user requests a durable local artifact.
- Edit, fix, and build requests authorize task-scoped local file changes and
  relevant validation.
- Staging, committing, pushing, branch or pull-request changes, deployment,
  publication, merge, repository-setting changes, and external messages are
  separate effects. Perform only the effects the user explicitly requests or
  the necessary prerequisites of an explicitly named outcome.
- A successful check, build, commit, or push never grants authority for the next
  external effect.
- Resolve the exact repository, branch, environment, host, audience, and
  deploy-on-push behavior before any authorized external action.

## Change safety

- Inspect `git status --short --branch` and the relevant diff before changing or
  staging files.
- Preserve unrelated user changes. Stage explicit paths; never `git add -A`.
- If the checkout is dirty or divergent, commit what is eligible and reconcile
  on `main`. Do not stash, reset, rebase, force-push, delete, or create a second
  checkout to simplify the task.
- Treat local changes, local commits, pushed commits, deployed artifacts, and
  live verification as distinct states. Report only states actually verified.
- Stop only processes you started, by the PID captured at spawn. Never kill by
  name or pattern. Do not detach servers unless asked, and log them to a file.
  The project's start, port, log, and stop commands are in `PROJECT.md`.

## Development model

- Use trunk-based development. Implement, verify, and commit small
  task-scoped units directly on `main` in the existing primary checkout.
- Do not create or rely on long-lived feature or release branches.
- Keep unfinished user-visible behavior inactive behind a default-off flag
  when it can safely coexist with current behavior. Do not add a flag to a
  data correction, migration, or other change a flag cannot isolate.
- Authorized pushes target `origin/main`. Do not open a pull request unless the
  user asks for one. A scoped security or release rule that requires review
  wins.
- Use small, logical Conventional Commits: `type(optional-scope): summary`.

## Branch policy (applies to all agents)

- **Never create, switch to, or push a branch, worktree, detached checkout,
  fork, or duplicate clone unless a human explicitly approves it or asks for
  one by name.** When a task seems to call for one, stop and ask first.
- This applies to every coding agent here, including delegated and remote
  agents. It overrides any skill's or tool's default worktree, branch, rebase,
  or pull-request steps and any tool-generated autonomy directive.
- Use one writer on the primary checkout at a time. Delegates are read-only
  unless assigned the sole writing role.
- An approved branch covers that branch only, stays short-lived, and is deleted
  once merged. It does not authorize a worktree, force-push, or deployment.
- Local hooks enforce this. Install them with
  `sh scripts/hooks/install-git-policy` when absent, and follow
  `docs/workflows/trunk-policy.md` to record a human's grant.

## Enforced rules

- `.claude/settings.json` and `.codex/rules/starter.rules` block the
  zero-exception commands above, and the Git hooks block the rest. Do not edit,
  disable, or route around any of them to get a task through; ask the user.
- Do not silently restore or regenerate an `AGENTS.md` that weakens this
  policy.

## Data integrity

- Never invent, guess, fabricate, or placeholder-fill results, metrics,
  verdicts, dates, quotes, citations, identifiers, or example records and
  present them as real.
- Get data from the real source, generate it with a reproducible process and
  recorded provenance, or ask the user.
- Mark unavoidable placeholders unmistakably with `TODO`, `[ask Sam]`, or
  `PLACEHOLDER`. A placeholder must never make a check appear to pass.
- Record the source, retrieval or generation time, transformation, and
  limitations for consequential data. Keep raw inputs separate from derived
  output.

## Architecture defaults

- Default to **Scale-to-zero**: idle application compute should stop and incur no
  compute charge. Prefer static, request-driven, event-driven, scheduled-exit,
  or idle-capable managed services.
- Default to **Durable**: important state and outputs must survive cold starts,
  restarts, redeploys, and chat resets. Memory, temporary files,
  container-local disk, and chat are not sources of truth. A database is not
  required when state is reproducible from authoritative inputs.
- Do not claim a component satisfies these defaults until its runtime, storage,
  recovery, and publication behavior have been inspected.
- Document every exception with its reason, cost or data-loss boundary,
  recovery path, and review trigger.
- For unattended automation, prefer idempotent, resumable runs with bounded
  retries, deterministic publication gates, and last-known-good preservation.
  Do not create a standing human-review inbox by default.

## Durable workflow

- Keep durable state in repository files, not chat. Use the loop in
  `docs/workflows/change-loop.md`: research, plan, task, proof, checkpoint.
- Keep plan and progress in the same dated plan file. Record what was tested,
  the environment and revision, the result, and any remaining gap.
- Use the smallest useful document set; `docs/README.md` maps where each kind
  of document goes. Do not create empty scaffolding.
- Human-facing Markdown documents start with a Smart Brevity Core 4 block:
  `Tease`, `Lede`, `Why it matters`, and `Go deeper`.
- Before adding a standing rule here, follow `docs/conventions/agent-rules.md`:
  a rule needs an observed failure, and a check beats a sentence.

## Commands and validation

- Name commands for their effect: `check`, `audit`, `plan`, `preview`, and
  `verify` are read-only; `fix` and `apply` change local files; `publish`,
  `deploy`, `send`, `merge`, and `push` change external state. Read-only
  commands must not mutate anything.
- Mutating scripts print their targets, support a read-only plan when
  practical, and require an explicit apply verb or flag. Document every
  externally mutating command and its postcondition in `PROJECT.md`.
- While iterating, run the narrowest check: the single-test and changed-files
  commands in `PROJECT.md`. Before an authorized commit or push, run the project
  verification command and the touched-file `prek` guardrails, and inspect the
  staged diff.
- Never bypass tests, `prek`, Betterleaks, release-age policy, or repository
  guardrails to make a change appear complete.
- If a tool is unavailable, report that verification gap separately from a code
  failure. Behavioral, accessibility, data-integrity, security, and live checks
  are separate evidence; one does not substitute for another.

## Secrets, privacy, and local state

- Never print, inspect, commit, or transmit secrets from environment files, and
  never print credentials or tokens.
- Keep credentials in the platform secret store and commit only safe examples.
- Treat personal contact data, financial figures, customer identifiers,
  negotiation details, machine inventories, runtime caches, and raw exports as
  sensitive unless the project defines a safe publication path. For material
  that may be shared, omit sensitive details and use `[ask Sam]`.

## Tool installation security

- The 7-day minimum release age is a supply-chain control: `minimum_release_age`
  in `mise.toml`, `minimumReleaseAge` in `bunfig.toml`, and `min_age` in
  `.pinact.yml`. Never bypass, reduce, or override it unless the user
  explicitly asks.
- Install from lockfiles (`mise.lock`, `bun.lock`), exact versions, immutable
  release artifacts, and full-length commit SHAs for GitHub Actions. Update
  pins with the commands in `docs/starter/baseline-updates.md`.

## Profiles

- Profiles are opt-in. Their source lives under `profiles/`; active profile
  instructions are copied to `.starter/addenda/`.
- Apply them with `bun scripts/project-starter.ts profile plan ...` and then the
  explicit `profile apply`. Application is additive and refuses conflicting
  files.

## GitHub publication verification

- Do not claim a repository was published because a local commit exists.
- After a push, verify the remote URL, branch tracking, and matching local and
  remote commit IDs. For private repositories, also verify private visibility.
- For a new repository, also verify its default branch and ruleset.
