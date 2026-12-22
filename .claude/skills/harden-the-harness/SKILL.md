---
name: harden-the-harness
description: Turn an agent mistake into a permanent fix. Use right after an agent did something wrong in this repository, when the user repeats a correction they have given before, or when someone asks to add, change, or remove a rule in AGENTS.md, a hook, a deny rule, or a verify check.
---

# Harden the harness

An agent mistake is a defect in the harness, not only in the session. Fix it so
it cannot happen again, with the cheapest mechanism that holds.

The policy is `docs/conventions/agent-rules.md`. Read it first; this skill is
the procedure.

## Steps

1. **State the failure in one sentence**: what the agent did, what it should
   have done, and when. If nothing actually went wrong, stop. A hypothetical
   improvement does not get a rule.
2. **Find the earliest point a machine could have caught it.** Try these in
   order and take the first that fits:
   - a test, or a check in `scripts/verify.sh` or `scripts/project-starter.ts`;
   - a Git hook in `scripts/hooks/`;
   - a deny or ask rule in `.claude/settings.json` and the matching rule in
     `.codex/rules/starter.rules`;
   - a script that makes the right action easy;
   - a line in a scoped `AGENTS.md` or profile addendum;
   - a line in the root `AGENTS.md`, only when nothing above works.
3. **Build it and prove it.** Reproduce the failure, add the mechanism, and
   show it now refuses or catches the same action. For a Codex rule, run
   `codex execpolicy check --rules .codex/rules/starter.rules -- <command>`.
4. **Record the origin** (incident and date) in the rule, the commit message,
   or a linked note.
5. **Keep `AGENTS.md` within its budget.** If you added a line, look for one a
   check now makes redundant and remove it. `bun scripts/project-starter.ts
   verify` fails over 200 lines.
6. **If the idea is declined**, add it with the reason to
   `docs/starter/declined-ideas.md`.

## Boundaries

- These files are the user's guardrails. Tightening them after a real failure
  is in scope. Loosening or removing one needs the user's explicit request.
- A rule that would apply to every project belongs in
  `ThatGuySam/project-starter` first, then reaches projects through
  `baseline apply`.
