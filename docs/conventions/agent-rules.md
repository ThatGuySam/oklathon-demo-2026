# Agent Rules

- `Tease:` A rule earns its place by preventing a mistake that happened.
- `Lede:` When an agent gets something wrong, fix it so it cannot recur: first
  with a check, script, or deny rule, and with a sentence in `AGENTS.md` only
  when nothing mechanical will do.
- `Why it matters:`
  - Every line of `AGENTS.md` is read on every task. Lines that guard against
    nothing dilute the ones that matter.
  - A check fails loudly every time. A sentence depends on the model choosing
    to follow it.
- `Go deeper:`
  - The budget is enforced by `bun scripts/project-starter.ts verify`.
  - The practice comes from Mitchell Hashimoto's
    [My AI Adoption Journey](https://mitchellh.com/writing/my-ai-adoption-journey)
    (2026-02-05), step 5: engineer the harness so the agent never makes that
    mistake again.

## When a rule may be added

1. **There was a real failure.** An agent did the wrong thing in a real
   session, or the user had to give the same correction twice. A hypothetical
   improvement does not qualify.
2. **A mechanism was considered first.** Work down this list and stop at the
   first that fits:
   - a test or a check in `scripts/verify.sh`;
   - a Git hook in `scripts/hooks/`;
   - a deny or ask rule in `.claude/settings.json` and
     `.codex/rules/starter.rules`;
   - a script that makes the right action the easy one, such as a command that
     runs one test or captures a screenshot;
   - a line in the nearest scoped `AGENTS.md` or a profile addendum;
   - a line in the root `AGENTS.md`.
3. **The rule records its origin.** State the incident and its date in the
   rule, in the commit message, or in a linked note, so a later reader can tell
   whether the reason still holds.

## Keeping the file lean

- `verify` fails when the root `AGENTS.md` exceeds 200 lines. Raise the limit
  only by a deliberate edit to `AGENTS_LINE_BUDGET` in
  `scripts/project-starter.ts`, with the reason in the commit.
- To add a line at the limit, remove or merge one. Prefer deleting a rule that
  a check now enforces.
- Rules about one stack go in a profile addendum. Rules about one directory go
  in that directory's `AGENTS.md`. Rules about one machine go in the
  `managed-macos` profile or the user's own agent configuration.
- Reserve "never" and "must" for real invariants, not house style.

## Declining an idea

Record a considered and declined rule or tool in
[`../starter/declined-ideas.md`](../starter/declined-ideas.md) with its reason,
so the same proposal is not argued again.
