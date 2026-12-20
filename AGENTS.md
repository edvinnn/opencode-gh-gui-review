# AGENTS.md

## Repository overview

`opencode-gh-gui-review` is a local OpenCode GUI plugin that adds a GitHub pull request review panel (and composer pill) powered by the `gh` CLI. The GUI is plain CommonJS JavaScript rendered with OpenCode's Psychoscript GUI contract; there is no Vite/SolidJS build step.

Key paths:

- `src/index.ts` — server plugin (`Plugin.define` id `gh-review`) registering RPC handlers.
- `src/rpc.ts` — shared Zod schemas and typed RPC contract (`gh-review`).
- `src/server/` — `gh` CLI runner and GitHub service (PR summary/files/threads/conversation, review submissions, replies, resolve, comments).
- `gui/plugin.toml` — Psychoscript GUI manifest (`id = "gh-review"`, contract `1.22`, `capabilities = ["server-rpc"]`).
- `gui/` — GUI plugin JavaScript (`init.js` composition root, `actions.js`, `render-*.js`, `state.js`, `diff.js`, `draft-storage.js`, etc.).
- `tests/` — Vitest unit tests, including pure GUI helpers and the line-selection state machine loaded as CommonJS.
- `README.md` — user/install/usage documentation and known limitations.

Do not change plugin source for documentation-only work unless strictly necessary. Keep `README.md`, `AGENTS.md`, and `.agents/skills/` in sync when behavior or workflow changes.

## Local checks

Node.js/npm are only needed for tests and type checking; the plugin itself has no build step.

```sh
npm install        # only if node_modules is missing
npm test           # Vitest unit tests
npm run typecheck  # server TS + strict-checked GUI JS against the 2.6 contract
```

## Local GUI testing in OpenCode 2.6.6

This sandbox has `opencode` v2.6.6 only; there is no `opencode-desktop` binary. The background service is `opencode serve --service` on `127.0.0.1:49374` (systemd-managed; restart with `systemctl --user restart opencode`, never `opencode service restart`). `opencode pair` prints one-time connect links valid for about 5 minutes that can be opened in the browse tool.

README commands using `opencode-desktop --plugin-dir`, `--plugin-hot`, and `--plugin-index` are **Desktop-only** and unavailable in this CLI/web environment. For the working web/CLI workflow:

1. Add this repository's absolute path to the `plugins` array in global `~/.config/opencode/opencode.jsonc` and let the server/config watcher pick it up (or reload the page). `opencode plugin list` should show `gh-review local <path>`.
2. On first load in the Rune web UI, click **Enable** in the **Enable plugin "GitHub Pull Request Review"?** approval dialog. The UI is a canvas, so click using canvas coordinates (not a DOM ref click). Approval is tied to the plugin files' SHA-256; editing `gui/plugin.toml` or GUI JS can ask again. The Rune trust entry is in localStorage (`rune.plugin_trust:srv:...`).
3. Follow `.agents/skills/gh-review-browser-test/SKILL.md` for the full setup, PR-session navigation, panel/diff/action test checklist, RPC smoke tests, and cleanup.

Useful diagnostics: `opencode plugin list --builtin`, `opencode debug config`, `opencode serve`, `opencode api`.

## Gotchas

- **The session directory matters.** The server runs `gh` from `session.directory`, so the session must be in a git worktree checked out on the PR branch. Selecting a project alone does not create an active session; create a real session in the worktree (e.g. send a tiny prompt) before expecting the composer PR pill.
- **Rune is a `<canvas>` with a transparent accessibility DOM.** Browse snapshots expose the aria tree, but clicking a snapshot/DOM ref often fails with "canvas is on top of it". Get each control's `getBoundingClientRect()` via eval and click its center x/y. Text fields are hidden textareas: focus/click the field and type real key events. Verify with fresh snapshots/screenshots; the first click/hover after a re-render can be ignored, so hover then click or retry. Clear the file filter with repeated Backspace rather than a single Ctrl+A+Backspace.
- **Write actions hit real GitHub.** Conversation comments, replies, resolve/unresolve, per-file review statuses, review submission, and Ask agent prompts sent to the agent all cause real writes/actions. Use a throwaway test PR and clean up intentionally; do not modify the existing test PR #22 unless explicitly intended. "Ask agent" prompts only fill the composer until sent.
- **RPC smoke tests work without a browser.** The `{"input": ...}` wrapper is required:
  ```sh
  opencode api POST /api/rpc/gh-review/summary -d '{"input":{"directory":"/absolute/path/to/worktree"}}'
  ```
- **Web/Rune persistence caveat.** `App.ReadDataFileAsync` / `App.WriteDataFileAsync` are annotated `@platform desktop` in the 2.6.4 SDK (contract 1.22), so `drafts.json` persistence does not work in the web host (no draft file appears; drafts vanish on reload). Per-file review statuses may also reset on reload in web even though localStorage has the persisted `Store.Value`. Do not chase these as plugin regressions in web; verify persistence claims in real Desktop.
- **Built-in "Open in Review tab"** opens the Review panel on the **Git changes** scope. On a clean worktree whose PR changes are committed, it shows "No changed files" rather than the PR diff (known limitation). Use the plugin's **Files** tab for committed PR review.
