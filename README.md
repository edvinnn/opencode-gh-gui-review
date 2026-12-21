# opencode-gh-gui-review

A local GUI plugin for OpenCode Desktop that adds a full GitHub pull request review experience alongside the built-in Review tab. It detects the pull request for the session branch with the GitHub CLI (`gh`) and lets you inspect the PR and participate in its review without leaving OpenCode.

<img width="1264" height="975" alt="Screenshot 2026-12-16 at 19 30 06" src="https://github.com/user-attachments/assets/172e58e8-d5b9-4864-bf4c-027b77aadddc" />


## Features

- **Composer pill**: shows the current branch's PR (`#number title`) with check status; its menu offers **Ask agent to review** (pastes the review prompt into the composer without sending, so it can be used to start a new session), **Open pull request review**, and **Open on GitHub**.
- **Pull request panel** (side panel tab):
  - **Header**: PR number, title, state (open/draft/merged/closed), conflicts, author, `head → base` branches, fork badge, size/commit stats, check summary, review decision, labels, reviewers, refresh, open on GitHub.
  - **Files tab**:
    - File list with filter, status badges, add/delete counts, rename info, per-file review status selection (`Approved`, `Viewed`, `Needs more attention`), and inline comment counters (strong for published comments, muted for staged drafts).
    - Built-in diff view for the PR patches (hunk headers, old/new line numbers, additions/deletions).
    - Inline review threads anchored to diff lines; resolved threads collapse and can be shown/hidden; outdated threads are listed separately.
    - Reply to a thread, resolve/unresolve it, or ask the agent to address it.
    - Hover a line and click `+` to add a pending inline comment draft, or drag from the `+` button to select a multi-line range and add a range comment. Drafts can be edited/removed before submitting.
    - **Open in Review tab** button opens the built-in Review panel tab and focuses the file there via the `review.changes` contract. The built-in panel opens on its **Git changes** (uncommitted) scope and the contract has no scope setter, so the button's help text and one-time toast hint explain switching the panel's scope to branch changes to view the PR diff.
  - **Conversation tab**: PR description, review events (approved / changes requested / commented), issue comments, and a box to post a new conversation comment. Comments have an "Ask agent about this comment" action.
  - **Checks tab**: check runs and statuses with links to details.
  - **Commits tab**: commits in the PR with links to GitHub.
  - **Review dialog**: submit `Comment`, `Approve`, or `Request changes` reviews, with an optional summary body and all pending inline comment drafts attached in one GitHub review call.
- **Agent actions**: **Ask agent to review** (in the panel header and the composer pill menu) and **Ask agent** on threads/comments insert a compact PR/thread summary prompt into the composer (it does not auto-send). The prompt steers the agent to fetch the full PR details itself with the `gh` CLI (`gh pr view`, `gh pr diff`, `gh api ...`).
- Uses the local `gh` CLI for all GitHub access. Works with GitHub.com and GitHub Enterprise hosts that `gh` is configured for.

## Requirements

- OpenCode Desktop **2.6.4+** with Psychoscript GUI plugins (GUI contract 1.22). The same plugin can also be loaded in the OpenCode **2.6.6+ web/CLI host** (`opencode serve` + Rune web UI) for development and browser testing; see [Development and testing](#development-and-testing) for web-host limitations.
- [GitHub CLI](https://cli.github.com/) installed and on `PATH`, signed in with `gh auth login`.
  - Read features need an account that can read the repository.
  - Comments, replies, resolving threads, and submitting reviews write to GitHub as the `gh` user, so the token needs the relevant `repo` permissions.
- Node.js + npm for tests and type checking only. The GUI plugin itself is plain CommonJS JavaScript and has **no build step**.

## Install in OpenCode

OpenCode reads GUI plugin entries from your **global** `opencode.jsonc` (usually `~/.config/opencode/opencode.jsonc`) — both Desktop and the CLI/web server use the same config. Add the absolute path of this directory to the `plugins` array, preserving your other settings. Replace `/absolute/path/to/opencode-gh-gui-review` below with the path where you cloned or placed this repository:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/absolute/path/to/opencode-gh-gui-review"
  ]
}
```

The repository's `package.json` exports `./gui-experimental` as `./gui/plugin.toml`; OpenCode loads the Psychoscript GUI from `gui/` and the server part from `src/index.ts`.

The first time the plugin loads, OpenCode asks you to **Enable plugin "GitHub Pull Request Review"**. It lists the `server-rpc` capability — needed for the GUI to call this plugin's server RPC methods — and waits for approval before running. The approval is tied to the plugin files' SHA-256, so editing files later asks again (except in `--plugin-dir` Desktop dev runs). In the Rune web UI the trust entry is stored in localStorage (`rune.plugin_trust:srv:...`).

On Desktop, check **Settings → Extensions → Plugins** for `gh-review` state and capabilities (see [Desktop-only development commands](#desktop-only-development-commands)); in CLI/web environments check `opencode plugin list` (see [OpenCode 2.6.6 web/CLI workflow](#opencode-266-webcli-workflow)). If it is not listed, make sure the global config file is the one the server reads and that `gui/plugin.toml` exists.

For published or Git-hosted copies, `opencode plugin add <package-or-git-source>` works too; this local private repository is normally configured by path.

### Windows Desktop with a WSL server

OpenCode Desktop loads GUI plugins from its own local sidecar server and its global config. When Desktop runs on Windows and the session is hosted by an OpenCode server inside WSL, configure the plugin in **both** global configs:

1. **Windows (Desktop's local server)** — `C:\Users\<you>\.config\opencode\opencode.jsonc`, using a path the Windows server can read. Either clone the repository on Windows, or point to the WSL copy through `\\wsl.localhost\<Distro>\...`. Remember to escape every backslash in JSON:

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

The panel and composer pill call the session's server through `Server.RpcAsync` with the session's server key and directory, so `gh` and repository paths run on the server that hosts the session. `gh` only needs to be installed and authenticated inside WSL.

## Development and testing

There is no Vite/SolidJS build: the GUI is plain CommonJS `.js` under `gui/` plus `gui/plugin.toml`.

```sh
npm install        # only if node_modules is missing
npm test           # unit tests (diff parser, line selection state machine, GitHub service, prompts, state)
npm run typecheck  # server TS + strict-checked GUI JS against the 2.6 contract
```

For repository agent instructions and task-specific workflows, see [`AGENTS.md`](AGENTS.md) and the skills under `.agents/skills/`:

- [`.agents/skills/gh-review-browser-test/SKILL.md`](.agents/skills/gh-review-browser-test/SKILL.md) — end-to-end browser testing in the OpenCode web/Rune UI (approval, PR session, canvas interaction, UI checklist, cleanup).
- [`.agents/skills/gh-review-rpc-smoke/SKILL.md`](.agents/skills/gh-review-rpc-smoke/SKILL.md) — headless RPC and config smoke tests without a browser.
- [`.agents/skills/gh-review-persistence-verify/SKILL.md`](.agents/skills/gh-review-persistence-verify/SKILL.md) — verifying draft and per-file status persistence, including web/Desktop host limitations.

### OpenCode 2.6.6 web/CLI workflow

In environments without OpenCode Desktop (for example an OpenCode 2.6.6 CLI/web sandbox), use `opencode serve` (the background service on `127.0.0.1:49374` in this sandbox) and the Rune web UI:

1. Add the repo's absolute path to the `plugins` array in the global `~/.config/opencode/opencode.jsonc` as shown in [Install in OpenCode](#install-in-opencode). The server/config watcher picks it up, or reload the page. `opencode plugin list` should show `gh-review local <path>`.
2. Get a one-time browser connect link with `opencode pair` (valid for about 5 minutes) and open it in the browse tool. `opencode-desktop` is not available in this environment.
3. On first load, click **Enable** in the **Enable plugin "GitHub Pull Request Review"?** dialog. The Rune UI is drawn on a `<canvas>` with a transparent accessibility DOM, so click buttons by their bounding-rect center coordinates rather than by DOM ref; see the skill for canvas interaction details.
4. `opencode plugin list --builtin`, `opencode debug config`, and `opencode serve` are useful diagnostics. RPC smoke tests work without a browser (the `{"input": ...}` wrapper is required):

   ```sh
   opencode api POST /api/rpc/gh-review/summary -d '{"input":{"directory":"/absolute/path/to/worktree"}}'
   ```

5. The session directory must be a worktree checked out on the PR branch, because the server runs `gh` in `session.directory`. Selecting a project alone does not create an active session; create a session in the worktree before expecting the composer PR pill.

Web-host limitation: draft persistence does not work in the Rune web host, and per-file review statuses may reset on reload. See [Notes and limitations](#notes-and-limitations) and the `gh-review-persistence-verify` skill; verify persistence claims in real Desktop.

### Desktop-only development commands

These commands require OpenCode Desktop (`opencode-desktop`); they are not available in the CLI-only 2.6.6 environment.

Run the GUI locally without installing/approving it permanently:

```sh
opencode-desktop --plugin-dir /absolute/path/to/opencode-gh-gui-review/gui
```

Live-reload GUI edits in place:

```sh
opencode-desktop --plugin-hot
```

Useful commands while developing in Desktop:

- `opencode-desktop --plugin-index` prints loaded plugins, their source, state, and contributions.
- **Settings → Extensions → Plugins** should list `gh-review` with its state and capabilities, and has **Reload** and a switch that turns the GUI off. If it is missing, check the global config file Desktop's local server reads and that `gui/plugin.toml` exists.
- Saving changes under `gui/` reloads the GUI in place when `--plugin-hot` is active. Server changes (`src/index.ts`, `src/server/*`, `src/rpc.ts`) still need the server to reload/restart.

Note that outside `--plugin-dir`, any change to `plugin.toml` or a `*.js` file changes the trust hash and makes OpenCode ask for approval again.

## Usage

1. Open a session in a git repository whose current branch has a PR on GitHub.
2. The composer pill shows `#<number> <title>` (with a red/warning tone when checks fail or are pending).
3. Open the full panel any of these ways:
   - Click the composer pill → **Open pull request review**.
   - Side panel **+** menu or built-in New tab view → **Pull request**.
   - Session row context menu → **Pull request**, or the composer **+** menu → **Open pull request review**.
   - Command palette → **Open pull request review** (default keybind `Ctrl/Cmd+Alt+P`, changeable in Settings → Shortcuts).
   - Type `/pr` in the composer.
4. In **Files**, click a line's `+` button (appears on hover in the gutter) to add an inline comment draft, or click and drag from the `+` button to select a multi-line range, then click **Add review comment**. Click **Submit review** in the header to submit a `Comment`, `Approve`, or `Request changes` review with your drafts.
5. Use **Reply**, **Resolve/Unresolve**, and the conversation composer to interact with existing PR discussions.
6. Use **Ask agent to review** (from the panel header or the composer pill menu) or **Ask agent** in a thread/comment to put a prompt into the composer; edit it if you like and press Enter. The agent is told to run `gh` itself for the full PR data. The pill menu option lets you paste the review prompt before opening the panel, including in a new session.

## Notes and limitations

- The plugin runs `gh` on the server side in the session directory (`session.directory`). It requires `gh` to be available in the environment where OpenCode's server runs. If the session directory is missing, not a directory, or unreadable by the server, RPC calls return an `invalid-directory` error with a directory-specific hint instead of a misleading `gh-missing` error.
- On Desktop, draft inline comment text is persisted in the plugin's confined data directory (`drafts.json`, reloaded on startup) so unsubmitted drafts survive window/plugin reloads and app restarts. The file is plaintext; drafts are removed after submission or when cleared. If two windows edit drafts concurrently, the last write wins. In the web/Rune host, `App.ReadDataFileAsync` / `App.WriteDataFileAsync` are `@platform desktop`, so draft persistence does not work and drafts vanish on reload; per-file review statuses may also reset on reload even though localStorage holds the persisted `Store.Value`.
- Loaded PR files, threads, and conversation data are cached per server and session directory while the plugin stays loaded, so switching side-panel tabs shows the previous data immediately; stale data refreshes in the background and Refresh always reloads.
- The diff view is a custom `ui.*` rendering of GitHub's plain-text patch (no syntax highlighting). This preserves inline line-anchored review threads and the hover `+` draft flow, which the native `ui.diffView` does not expose for custom PR patches.
- Only the PR associated with the current branch is detected (`gh pr view`); there is no PR picker for arbitrary PRs.
- OpenCode Desktop loads GUI plugins from its own local sidecar server and global `opencode.json(c)`. When Desktop is connected to another server (for example Windows Desktop with a WSL or SSH server), configure the plugin in both the Desktop's local global config (for the GUI part) and the session server's global `opencode.json(c)` (for the server/RPC part). The panel and composer pill call the session's server through `Server.RpcAsync`, so `gh` and repository paths run on the server that hosts the session.
- Inline comments can be single-line or multi-line ranges within one diff hunk on one side (`startLine`/`startSide` are sent to GitHub); cross-side ranges spanning added and deleted lines are not offered in the UI.
- **Open in Review tab** opens the built-in Review panel on its **Git changes** (uncommitted) scope. The `review.changes` contract exposes no scope setter, so the plugin cannot switch it to the panel's **Branch changes** scope; on a clean worktree whose PR changes are committed, the default scope shows "No changed files" (the action shows a toast hint). Switch the scope inside the Review panel for committed branch changes, or use this plugin's **Files** tab for the GitHub PR diff and review threads.
- Review submission errors from GitHub (for example approving your own PR or missing permissions) are shown in the review dialog.
- This is a local personal plugin (`private: true`), not published to npm.

## Architecture

- `src/index.ts` — server part (`Plugin.define` id `gh-review`); registers the typed RPC contract with `ctx.rpc.register`.
- `src/rpc.ts` — shared Zod schemas and RPC definition (`GhReviewRpc`, id `gh-review`) used by server and tests.
- `src/server/gh.ts` — runs the `gh` binary with timeouts/abort support, validates the session directory, and classifies failures (`gh-missing`, `unauthenticated`, `invalid-directory`, `not-git`, `no-pr`, etc.).
- `src/server/github.ts` — GitHub service: `gh pr view`, REST (`gh api`) for files/comments/reviews, GraphQL for review threads, and mutations (create review, reply, resolve/unresolve, conversation comment). The runner is injectable for tests.
- `gui/plugin.toml` — Psychoscript GUI manifest (`id = "gh-review"`, contract `1.22`, `capabilities = ["server-rpc"]`).
- `gui/init.js` — GUI window half (`plugin.defineWindow`) and composition root: host services, RPC bridge, shared wiring, and the plugin contributions (panel, command, side-panel menu row, composer pill, review dialog).
- `gui/actions.js` — RPC-backed actions and mutations: refresh/prune of stale entries, inline drafts, replies, resolve toggles, conversation comments, the review dialog flow, per-file statuses.
- `gui/editors.js` — host-owned editor slots: fixed filter/comment/summary fields plus dynamic reply/draft/inline maps.
- `gui/interaction.js` — line selection state for inline comments: the hover-`+` click-drag state machine (the only drag source) and the pending selection.
- `gui/ui-state.js` — ephemeral per-scope UI state (sidebar toggles, thread expansion/busy flags, conversation busy).
- `gui/render-*.js` — `ui.*` renderers: `render-panel` (panel root, empty state, tabs), `render-header`, `render-files` (file list + diff pane), `render-diff` (hunk rows, `+` anchors, attached cards), `render-conversation`, `render-checks-commits`, `render-dialog`.
- `gui/format-ui.js` — shared UI building blocks: badges, avatars, status colors/icons/verbs, time labels, error card.
- `gui/types.d.ts` — shared JSDoc typedefs used by the strict-checked GUI JavaScript modules.
- `gui/state.js` — cached PR summary/review data, pending inline draft comments, and async loading state.
- `gui/draft-storage.js` — debounced, confined persistence (`App.*Data*Async`) for unsubmitted review drafts.
- `gui/diff.js` — unified patch parser plus row helpers used by the custom diff renderer.
- `gui/file-review.js` — per-file review statuses, persistence-map helpers, and inline comment counters.
- `gui/review-tab.js` — label, help text, and scope hint copy for opening the built-in Review tab.
- `gui/format.js`, `gui/prompts.js` — formatting and agent prompt builders.
- `tests/` — unit tests, including the GUI's pure helpers and the line-selection state machine loaded as CommonJS.
