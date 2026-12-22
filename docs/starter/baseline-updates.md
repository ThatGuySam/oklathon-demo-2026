# Baseline Updates

- `Tease:` Audit starter changes without overwriting project choices.
- `Lede:` Generated repositories compare their recorded baseline hashes with a
  clean incoming starter checkout and apply only safe, unmodified managed-file
  updates.
- `Why it matters:`
  - GitHub template repositories begin with unrelated history, so ordinary
    upstream merges do not provide a safe update path.
  - Project-owned instructions and configuration must survive baseline
    evolution.
- `Go deeper:`
  - Audit first.
  - Reconcile merge-policy files manually.

## Provenance

`.starter/baseline.json` records:

- starter source and version;
- release revision when one has been published;
- tracked baseline files;
- each file's policy and generation-time SHA-256;
- merge-policy paths still awaiting manual reconciliation.

The release revision remains `null` in an uncommitted working tree. Set it only
to a real tag or commit during an authorized release.

## Audit

Obtain a clean local checkout of the incoming starter separately, then run:

```sh
bun scripts/project-starter.ts baseline audit \
  --source /absolute/path/to/incoming/project-starter
```

States:

| State | Meaning |
|---|---|
| `current` | Local and incoming content match |
| `local-only` | Only the project changed the file |
| `safe-update` | Only the incoming starter changed a known file |
| `new` | Incoming starter added a tracked file |
| `manual-reconcile` | Both sides changed a merge-policy file |
| `conflict` | Both sides changed a managed file |
| `source-dirty` | Incoming content does not match its own manifest |
| `source-removed` | The incoming baseline no longer tracks the local file |

## Apply

```sh
bun scripts/project-starter.ts baseline apply \
  --source /absolute/path/to/incoming/project-starter
```

Apply behavior:

- refuses dirty incoming baseline evidence;
- refuses managed-file conflicts;
- copies only `new` and `safe-update` files;
- preserves manual-reconcile and local-only files;
- never deletes a source-removed file automatically;
- updates provenance while retaining the old base hash for unresolved
  merge-policy files.

The command changes local files only. Review and validate the diff before any
staging, commit, or publication.

## Updating pins

Tools, GitHub Actions, and npm packages are pinned to exact versions, and
nothing moves them automatically. There is no update bot and no pull-request
queue. Run these on purpose, in the starter first, then carry the result to
projects with `baseline apply`. Every command honors the 7-day release age.

Read-only:

```sh
mise outdated                  # pinned tools with newer releases
pinact run --check             # actions not pinned, or pinned too recently
bun outdated                   # npm packages, in a project with package.json
```

Apply, then review the diff and run `bash scripts/verify.sh`:

```sh
mise use --pin <tool>@<version>                    # then: mise lock --platform linux-x64,macos-arm64
pinact run --update                                # newest release at least 7 days old
bun update <package>                               # respects minimumReleaseAge in bunfig.toml
```

`mise.lock` records each tool's download URL and checksum for Linux x64 and
macOS arm64. CI installs with `MISE_LOCKED=1`, so a tool missing from the
lockfile fails the run instead of being resolved on the spot. Regenerate the
lockfile whenever `mise.toml` changes.

Known gap, 2026-11-16: shellcheck 0.10.0 publishes no checksums, so its
lockfile entries carry one only for a platform where it was actually installed
(macOS arm64). A locked install of shellcheck on Linux fails. CI installs only
the secret scanner, so it is unaffected; record the Linux checksum by running
`mise install shellcheck` on a Linux x64 machine and committing the lockfile.
