# opencode-gh-gui-review

A local GUI plugin for OpenCode Desktop that adds a full GitHub pull request review experience alongside the built-in Review tab. It detects the pull request for the session branch with the GitHub CLI (`gh`) and lets you inspect the PR and participate in its review without leaving OpenCode.

<img width="1264" height="975" alt="Screenshot 2026-12-16 at 19 30 06" src="https://github.com/user-attachments/assets/172e58e8-d5b9-4864-bf4c-027b77aadddc" />


## Features

- **Composer pill**: shows the current branch's PR (`#number title`) with check status; click for actions or to open the review panel.
- **Pull request panel** (side panel tab):
  - **Header**: PR number, title, state (open/draft/merged/closed), conflicts, author, `head → base` branches, fork badge, size/commit stats, check summary, review decision, labels, reviewers, refresh, open on GitHub.
  - **Files tab**:
    - File list with filter, status badges, add/delete counts, rename info, and unresolved thread counts.
    - Built-in diff view for the PR patches (hunk headers, old/new line numbers, additions/deletions).
    - Inline review threads anchored to diff lines; resolved threads collapse and can be shown/hidden; outdated threads are listed separately.
    - Reply to a thread, resolve/unresolve it, or ask the agent to address it.
    - Hover a line and click `+` to add a pending inline comment draft. Drafts can be edited/removed before submitting.
    - **Open in Review tab** button opens the built-in Review panel tab and focuses the file there via the `review.changes` contract.
  - **Conversation tab**: PR description, review events (approved / changes requested / commented), issue comments, and a box to post a new conversation comment. Comments have an "Ask agent about this comment" action.
  - **Checks tab**: check runs and statuses with links to details.
  - **Commits tab**: commits in the PR with links to GitHub.
  - **Review dialog**: submit `Comment`, `Approve`, or `Request changes` reviews, with an optional summary body and all pending inline comment drafts attached in one GitHub review call.
- **Agent actions**: "Ask agent to review" and "Ask agent" on threads/comments insert a compact PR/thread summary prompt into the composer (it does not auto-send). The prompt steers the agent to fetch the full PR details itself with the `gh` CLI (`gh pr view`, `gh pr diff`, `gh api ...`).
- Uses the local `gh` CLI for all GitHub access. Works with GitHub.com and GitHub Enterprise hosts that `gh` is configured for.

## Requirements

- OpenCode Desktop with the GUI plugin SDK (`@opencode/plugin` 2.5.x in this repo).
- [GitHub CLI](https://cli.github.com/) installed and on `PATH`, signed in with `gh auth login`.
  - Read features need an account that can read the repository.
  - Comments, replies, resolving threads, and submitting reviews write to GitHub as the `gh` user, so the token needs the relevant `repo` permissions.
- Node.js + npm to install dependencies and build the GUI bundle.

## Build

```sh
npm install
npm run build
```

This produces `dist/gui-experimental.cjs`, which the OpenCode Desktop app loads as the plugin's GUI entry.

## Install in OpenCode Desktop

OpenCode Desktop reads GUI plugin entries from your **global** `opencode.jsonc` (usually `~/.config/opencode/opencode.jsonc`). Add the absolute path of this directory to the `plugins` array, preserving your other settings. Replace `/absolute/path/to/opencode-gh-gui-review` below with the path where you cloned or placed this repository:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/absolute/path/to/opencode-gh-gui-review"
  ]
}
```

Then check **Settings → Extensions → Plugins** in Desktop: `gh-review` should appear and be active. If it is not listed, make sure `dist/gui-experimental.cjs` exists (run `npm run build`) and that the config is the global one.

### Windows Desktop with a WSL server

OpenCode Desktop only loads GUI plugins from its own local server. When Desktop runs on Windows and the session is hosted by an OpenCode server inside WSL, configure the plugin in **both** global configs:

1. **Windows (Desktop's own server)** — `C:\Users\<you>\.config\opencode\opencode.jsonc`, using a path the Windows server can read. Either clone the repository on Windows, or point to the WSL copy through `\\wsl.localhost\<Distro>\...`. Remember to escape every backslash in JSON:

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [
       "\\\\wsl.localhost\\Ubuntu\\home\\<user>\\projects\\opencode-gh-gui-review"
     ]
   }
   ```

   A single-backslash path like `"\\wsl.localhost\Ubuntu\..."` is invalid JSON and makes OpenCode reject the whole config file.

2. **WSL server (the session's server)** — `~/.config/opencode/opencode.jsonc` inside WSL, with the normal Linux path:

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["/home/<user>/projects/opencode-gh-gui-review"]
   }
   ```

Run `npm install && npm run build` once; the Vite output in `dist/gui-experimental.cjs` is plain cross-platform JavaScript and can be built inside WSL even when the Windows server reads it over the UNC path. `gh` only needs to be installed and authenticated inside WSL, where the session server runs, because the panel's RPC calls target the session's server. Reload the Desktop window after changing the config or rebuilding.

Optionally, clone the repository on Windows instead of using `\\wsl.localhost` if you want reliable file watching: the Windows server logs non-fatal `EISDIR` watcher errors when watching directories over UNC, so auto-reload of the GUI bundle may not work there.

## Usage

1. Open a session in a git repository whose current branch has a PR on GitHub.
2. The composer pill shows `#<number> <title>` (with a red/warning tone when checks fail or are pending).
3. Open the full panel any of these ways:
   - Click the composer pill → **Open pull request review**.
   - Side panel **+** menu → **Pull request**.
   - Command palette → **Open pull request review** (default keybind `Ctrl/Cmd+Alt+P`, changeable in Settings → Shortcuts).
   - Type `/pr` in the composer.
4. In **Files**, click a line's `+` button (appears on hover in the gutter) to add an inline comment draft. Click **Submit review** in the header to submit a `Comment`, `Approve`, or `Request changes` review with your drafts.
5. Use **Reply**, **Resolve/Unresolve**, and the conversation composer to interact with existing PR discussions.
6. Use **Ask agent to review** or **Ask agent** in a thread/comment to put a prompt into the composer; edit it if you like and press Enter. The agent is told to run `gh` itself for the full PR data.

## Notes and limitations

- The plugin runs `gh` on the server side in the session directory (`session.directory`). It requires `gh` to be available in the environment where OpenCode's server runs.
- Draft inline comments are kept in the window's memory until submitted; closing/reloading the window discards unsubmitted drafts.
- Loaded PR files, threads, and conversation data are cached per session directory while the plugin stays loaded, so switching side-panel tabs shows the previous data immediately; stale data refreshes in the background and Refresh always reloads.
- The diff view is a lightweight plain-text diff (no syntax highlighting).
- Only the PR associated with the current branch is detected (`gh pr view`); there is no PR picker for arbitrary PRs.
- OpenCode Desktop only loads GUI plugins from its own local server. When the Desktop app is connected to another server (for example Windows Desktop with a WSL or SSH server), configure the plugin in both the Desktop's own global `opencode.json(c)` (for the GUI part, using a path the Desktop's local server can read) and the session server's global `opencode.json(c)` (for the server/RPC part). The panel and composer pill call the session's server through its own client, so `gh` and repository paths run on the server that hosts the session.
- Inline comments are single-line anchored; multi-line ranges are not exposed in the UI yet (the RPC supports `startLine`/`startSide` for future use).
- Review submission errors from GitHub (for example approving your own PR or missing permissions) are shown in the review dialog.
- This is a local personal plugin (`private: true`), not published to npm.

## Architecture

- `src/index.ts` — server part (`Plugin.define` id `gh-review`); registers the typed RPC contract with `ctx.rpc.register`.
- `src/rpc.ts` — shared Zod schemas and RPC definition (`GhReviewRpc`, id `gh-review`) used by server and GUI.
- `src/server/gh.ts` — runs the `gh` binary with timeouts/abort support and classifies failures (`gh-missing`, `unauthenticated`, `not-git`, `no-pr`, etc.).
- `src/server/github.ts` — GitHub service: `gh pr view`, REST (`gh api`) for files/comments/reviews, GraphQL for review threads, and mutations (create review, reply, resolve/unresolve, conversation comment). The runner is injectable for tests.
- `src/shared/diff.ts` — unified patch parser used by the GUI diff view.
- `src/gui.tsx` — GUI entry point (`Plugin.define({ ...definition, setup })`).
- `src/gui/window.tsx` — window setup: panel, command, menu item, composer pill, styles.
- `src/gui/panel.tsx` — PR panel shell and data loading; `files.tsx`, `thread-card.tsx`, `conversation.tsx`, `checks.tsx`, `commits.tsx`, `review-dialog.tsx` — UI pieces.
- `src/gui/state.ts` — shared reactive PR summary cache and draft comment store.
- `src/gui/prompts.ts` — agent prompt builders.
- `src/gui/styles.css` — scoped styles using OpenCode's theme CSS variables.

## Development

```sh
npm run dev        # vite build --watch: rebuilds dist/gui-experimental.cjs; GUI reloads on rebuild
npm test           # unit tests (diff parser, service normalization/mutations, prompts)
npm run typecheck  # tsc --noEmit
npm run build      # production GUI bundle
```

Note: per OpenCode's plugin docs, rebuilding reloads the plugin's GUI in Desktop windows; changes to the server part (`src/index.ts`, `src/server/*`, `src/rpc.ts`) require the server plugin to be reloaded/restarted.
