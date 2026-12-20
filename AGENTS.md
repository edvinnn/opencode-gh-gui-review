# AGENTS.md

## Repository overview

`opencode-gh-gui-review` is a local OpenCode GUI plugin that adds a GitHub pull request review panel (and composer pill) powered by the `gh` CLI. The GUI is plain CommonJS JavaScript rendered with OpenCode's Psychoscript GUI contract; there is no Vite/SolidJS build step.

Key paths:

- `src/index.ts` — server plugin (`Plugin.define` id `gh-review`) registering RPC handlers.
- `src/rpc.ts` — shared Zod schemas and typed RPC contract (`gh-review`).
- `src/server/` — `gh` CLI runner and GitHub service (PR summary/files/threads/conversation, review submissions, replies, resolve, comments).
- `gui/plugin.toml` — Psychoscript GUI manifest (`id = "gh-review"`, contract `1.22`, `capabilities = ["server-rpc"]`).
- `gui/` — GUI plugin JavaScript (`init.js`, `actions.js`, `render-*.js`, and state/diff/storage helpers).
- `tests/` — Vitest unit tests, including pure GUI helpers and the line-selection state machine loaded as CommonJS.
- `.agents/skills/` — task-specific workflows; see the skills index below.
- `README.md` — user/install/usage documentation and known limitations.

## Setup and local checks

Node.js/npm are only needed for tests and type checking; the plugin itself has no build step. `gh` must be installed and authenticated (`gh auth status`) for any runtime or integration checks.

```sh
npm install        # only if node_modules is missing
npm test           # Vitest unit tests
npm run typecheck  # server TS + strict-checked GUI JS against the 2.6 contract
```

Keep the strict GUI typecheck passing, and add or update Vitest coverage for pure helpers where practical. Do not change plugin source for documentation-only work unless strictly necessary. Keep `README.md`, `AGENTS.md`, and the relevant skill in sync when behavior or workflow changes.

## Pull requests

- Pull requests that change the UI (anything under `gui/`) must include screenshot or image evidence in the PR description demonstrating the changed UI. Capture the relevant before/after or updated behavior in the running OpenCode host and attach the image(s) to the PR description.

## OpenCode environment

- This plugin targets OpenCode Desktop 2.6.4+ (GUI contract 1.22) and can also be loaded in the OpenCode 2.6.6+ web/CLI host (`opencode serve` + Rune web UI) for development and testing.
- README commands using `opencode-desktop --plugin-dir`, `--plugin-hot`, and `--plugin-index` are **Desktop-only**; CLI/web environments use `opencode` commands instead.
- The GUI plugin is loaded by adding this repository's absolute path to the `plugins` array in the global `~/.config/opencode/opencode.jsonc`. Check `opencode plugin list` (should show `gh-review local <path>`), `opencode plugin list --builtin`, and `opencode debug config` for diagnostics. Use `opencode --version` and `opencode debug paths` to discover host/version details.
- `opencode pair` prints one-time browser connect links (valid for about 5 minutes) for the Rune web UI / browse tool.
- Restart the background server with its normal service manager after config or `src/` changes (in the systemd sandbox: `systemctl --user restart opencode`, never `opencode service restart`).

## Skills

Load the skill for the task at hand rather than keeping mission-specific steps in this file:

| Skill | Use when |
| --- | --- |
| `.agents/skills/gh-review-browser-test/SKILL.md` | You need to load/approve the plugin in the Rune web UI and browser-test the panel, diff, inline comments, review dialog, or other UI actions end to end. |
| `.agents/skills/gh-review-rpc-smoke/SKILL.md` | You want a fast headless check that the plugin is loaded and its RPC methods return valid PR data, without a browser. |
| `.agents/skills/gh-review-persistence-verify/SKILL.md` | You need to verify draft or per-file review status persistence across reloads/restarts, or explain web/Rune host limitations. |

## Key invariants

- The server runs `gh` from `session.directory`, and only detects the PR for the current branch (`gh pr view`). A session must be in a git worktree checked out on the PR branch. Missing, non-directory, or unreadable session directories return `invalid-directory` rather than `gh-missing`.
- GitHub writes are real: conversation comments, replies, resolve/unresolve, per-file review statuses, and review submissions mutate GitHub. Use a throwaway test PR and clean up; do not modify the existing test PR #22 unless explicitly intended.
- Host limitations (web/Rune persistence and the built-in Review tab opened by "Open in Review tab" defaulting to the uncommitted Git changes scope, with no `review.changes` scope setter) are documented in the README and the relevant skills above.
