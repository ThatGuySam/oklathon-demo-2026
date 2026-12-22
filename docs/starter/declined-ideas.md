# Declined Ideas

- `Tease:` What the starter chose not to adopt, and why.
- `Lede:` Each row is a rule, tool, or practice that was considered for the
  starter and declined, so the same proposal is not argued again.
- `Why it matters:`
  - A declined idea with no record gets re-proposed by the next agent.
  - The reason shows what would have to change for the answer to change.
- `Go deeper:`
  - The bar for adding a rule is in
    [`../conventions/agent-rules.md`](../conventions/agent-rules.md).
  - Rows dated 2026-11-16 come from a review of practitioner repositories
    (Anthony Fu, Theo Browne, Mitchell Hashimoto, Matt Pocock, and others).

| Idea | Source | Declined | Reason |
|---|---|---|---|
| Dependabot or Renovate pull requests | Ghostty | 2026-11-16 | Creates a standing review inbox. Pins are updated on demand; see `baseline-updates.md`. |
| Reusable workflows referenced at `@main` | Anthony Fu | 2026-07-30 | Breaks the full-SHA pinning rule. |
| Required pull requests and required status checks on `main` | Earlier starter ruleset | 2026-11-16 | Trunk-based development pushes directly to `main`. CI still runs on every push. |
| AI disclosure policy, vouch lists | Ghostty, T3 Code | 2026-11-16 | Built for public projects with outside contributors. |
| PR size limits and review bots | T3 Code | 2026-11-16 | Assumes a pull-request flow. |
| Always-on or parallel implementer agents | Mitchell Hashimoto, Matt Pocock | 2026-11-16 | Conflicts with one writer per checkout and no worktrees without approval. |
| Vite+ and `tsgo` | T3 Code | 2026-11-16 | A stack migration, not a starter rule; practitioners disagree on timing. |
| pnpm catalogs | Anthony Fu | 2026-11-16 | pnpm-specific, and the profile has few dependencies. |
| `@antfu/eslint-config` | Anthony Fu | 2026-11-16 | The profile already uses Biome and oxlint. |
| Committed `skills-lock.json` | Anthony Fu | 2026-11-16 | Skills are global and partly private. Revisit if remote agents need project-pinned skills. |
| `ts-reset`, `t3-env` as defaults | Matt Pocock, Theo Browne | 2026-11-16 | Per-project choices; `ts-reset` is application-only. |
| API snapshot tests, npm trusted publishing | Anthony Fu | 2026-11-16 | Only matter at first publish; the library profile is private by default. |
| OpenSSF Scorecard | Candidate list | 2026-11-16 | Aimed at public repositories; zizmor covers the workflow checks. |
| `typos` spell check in CI | Ghostty | 2026-11-16 | No observed failure to justify it. |
| Mandatory red/green TDD rule | Matt Pocock, Simon Willison | 2026-11-16 | Available as a skill; a blanket rule would be house style. |
| Nix dev environment | Ghostty | 2026-11-16 | mise fills this role. |

## Deferred, not declined

| Idea | Source | Deferred | What would settle it |
|---|---|---|---|
| GitHub workflow lockfile (`.github/workflows/actions.lock`, `gh actions-lock`) | GitHub, generally available 2026-10-28 | 2026-11-16 | The concept page does not give the install command or say what happens to a run when a dependency is missing, and the documented update path is Dependabot. Trial it on the starter alone once the how-to has been read and one manual update cycle works without a bot. SHA pins plus pinact and zizmor cover the direct dependencies meanwhile. |
