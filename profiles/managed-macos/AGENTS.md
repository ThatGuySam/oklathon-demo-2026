# Managed macOS Profile Instructions

These rules describe Sam's Mac, not the project. Apply this profile only to
repositories whose agents run there.

## Browser automation

- Never take over the user's existing Firefox windows or tabs. Create and use a
  dedicated window for the task, and close only that window.
- Do not launch installed Chrome or Chromium binaries from `node_repl`.
- Use the bundled browser integration for interactive work. Run project-owned
  Playwright suites through their repository command.

## GitHub authentication

- A sandboxed `gh auth status` may not see credentials stored in macOS Keychain
  and may incorrectly report an old token as invalid.
- If sandboxed `gh auth status` fails, rerun it once with narrowly scoped host
  access before starting device login.
- Treat the host result as authoritative for Keychain-backed authentication.
- Never expose credentials or run `gh auth status --show-token`.
