---
name: gh-review-browser-test
description: Run and browser-test the opencode-gh-gui-review GUI plugin in OpenCode 2.6.x web/CLI (Rune canvas UI), including plugin approval, opening a PR worktree session, testing the PR panel/diff/actions, and cleanup.
---

# Browser-testing the gh-review GUI plugin

Use this when changing this repository's GUI or server code and you need to verify the plugin in a real OpenCode UI. See `AGENTS.md` for repo setup, local checks, and environment basics. Load the browse skill (`browse:browse`) before driving the browser.

## 1. Preconditions

- Run the local checks from `AGENTS.md` and confirm `gh auth status` succeeds in the server environment.
- Record the original contents of `~/.config/opencode/opencode.jsonc` so you can restore it during cleanup.
- Connect the browse tool with `opencode pair` (one-time link, valid for about 5 minutes; re-run if expired).
- **Sandbox specifics:** in the verified 2.6.6 sandbox only `opencode` v2.6.6 is installed (no `opencode-desktop`), and the background service is `opencode serve --service` on `127.0.0.1:49374` (restart guidance is in `AGENTS.md`). On other hosts, discover the server/version with `opencode --version`, `opencode debug config`, and `opencode debug paths`.

## 2. Load and approve the plugin

1. Add this repository's absolute path to the `plugins` array in the global `~/.config/opencode/opencode.jsonc`, preserving other settings and JSONC comments:

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [
       "/absolute/path/to/opencode-gh-gui-review"
     ]
   }
   ```

2. Let the server/config watcher pick up the change, or reload the page. Check `opencode plugin list`; it should show `gh-review local <absolute-path>`. For diagnostics use `opencode plugin list --builtin` and `opencode debug config`; for a browserless sanity check see the `gh-review-rpc-smoke` skill.
3. In the Rune web UI, first load shows the approval dialog **Enable plugin "GitHub Pull Request Review"?** with an **Enable** button. Click **Enable** using canvas coordinates (section 3). The trust entry lives in localStorage under a key starting `rune.plugin_trust:srv:...`.
4. Approval is tied to the SHA-256 of the plugin files. Editing `gui/plugin.toml` or GUI JS changes the trust hash and asks for approval again; re-approve after such edits. GUI changes can be picked up on page reload; server changes under `src/` need the server reloaded/restarted (see `AGENTS.md` for restart guidance).

If the plugin is missing or the dialog does not appear, verify the config path and `gui/plugin.toml`, check `opencode plugin list`, then reload the page.

## 3. Rune canvas + browse tool interaction

The OpenCode/Rune UI is rendered on a `<canvas>` with a transparent accessibility DOM layered over it.

- Browse snapshots expose the aria tree, but clicking a snapshot/DOM ref often fails with "canvas is on top of it".
- For each control, read its `getBoundingClientRect()` via eval and click its center x/y with the browse click tool. Match the accessible node by its snapshot ref or aria-label/text, then compute `{ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }`.
- Text fields are hidden textareas. Click/focus the field (by coordinates), then type real key events with `type`/`press`; do not rely on DOM value assignment.
- Verify each action with a fresh snapshot or screenshot. The first click or hover after a re-render can be swallowed — hover then click, or retry after checking state.
- Clear the Files tab filter with repeated Backspace rather than a single Ctrl+A/Backspace.
- Drags, open menus, and dialogs can swallow the next click; verify the new state before clicking again.

## 4. Open a PR session in the worktree

The plugin runs `gh` in `session.directory`, so use a worktree checked out on the PR branch. A session in `/home/edvin` or on another branch cannot see the PR.

For read-only checks you can reuse the existing test PR #22 branch/worktree. For write actions, create a throwaway PR from a scratch branch/worktree, for example:

```sh
git worktree add /tmp/gh-review-test -b test/gh-review-<suffix> origin/main
cd /tmp/gh-review-test
# make a small commit so the PR has a diff, then:
git push -u origin HEAD
gh pr create --fill --base main
```

1. In the UI choose **Choose project → Add project**.
2. Type the absolute worktree path into the folder path field and press Enter.
3. Click **Select folder**. Selecting a project does **not** create an active session.
4. Create a new session in that project/worktree (for example, send a tiny prompt) so a real session exists. The composer PR pill only appears once a real session exists and its directory is on a branch with an open PR.
5. Click the composer pill → **Open pull request review**. Alternatives: side panel **+** menu or built-in New tab view → **Pull request**; session row context menu → **Pull request**; composer **+** menu → **Open pull request review**; command palette → **Open pull request review**; or type `/pr` in the composer.

## 5. Test checklist

Exercise reads first, then writes only on a throwaway PR.

- **Panel/header:** PR number, title, state, author, `head → base`, size/commit stats, checks summary, labels, reviewers, refresh, open on GitHub. Verify the **Files**, **Conversation**, **Checks**, and **Commits** tabs load.
- **Files/diff:** file list and filter, status badges, add/delete counts, rename info, per-file review status (`Approved`, `Viewed`, `Needs more attention`) and review progress, diff hunk headers/old-new line numbers, inline comment counters, resolved-thread toggle, wrap-lines toggle.
- **Single-line inline comment:** hover a diff line's gutter `+`, click it, type the comment, then Ctrl/Cmd+Enter (or **Add to review**). The header action changes to `Submit review (N drafts)`.
- **Multi-line inline comment:** hover a gutter `+`, drag from one `+` to another; the selection card shows `Lines X–Y · new side`. Click **Add review comment**, type, then Ctrl/Cmd+Enter. Ranges stay within one hunk and one side.
- **Review dialog:** open **Submit review** / **Submit review (N drafts)**. Verify action select (`Comment`, `Approve`, `Request changes`), optional summary field, draft list and **Remove**. Submitting writes a real GitHub review.
- **Conversation:** PR description, review events, issue comments; posting a conversation comment; replying to a thread; resolve/unresolve. **Ask agent about this comment** and thread **Ask agent** insert a prompt into the composer without sending it.
- **Checks/Commits:** verify rows and external links. **Ask agent to review** (panel header and composer pill menu) inserts a prompt into the composer without sending it.
- **Open in Review tab:** opens the built-in Review panel on its **Git changes** (uncommitted) scope and shows a one-time toast hint about the default scope. The `review.changes` contract has no scope setter, so on a clean worktree with only committed PR branch changes the panel shows "No changed files" until you switch its scope to **Branch changes** in the panel; use the plugin's **Files** tab for the GitHub PR diff and review threads.
- **Persistence checks:** do not judge reload persistence from the web UI alone; see the `gh-review-persistence-verify` skill for expected web/Rune vs Desktop behavior.

### Safety for write actions

Conversation comments, replies, resolve/unresolve, per-file review statuses, and review submission all make real GitHub writes. Use a throwaway test PR/branch; do not modify the existing test PR #22 unless explicitly intended. Verify writes with fresh UI snapshots and `gh pr view` / `gh api`, then clean up.

## 6. Cleanup

- Restore `~/.config/opencode/opencode.jsonc` to its original contents (remove the repo path if you added it; leave pre-existing entries alone) and reload config/page. Verify `opencode plugin list` matches the restored config.
- Close the browse tab/pairing session. Leave the shared background server running; stop any separate server you started.
- Clean up GitHub test artifacts: delete/close any throwaway PR/branch you created, and delete only the comments, reviews, or replies you added on shared test PRs. Restore any resolved/file-status state you changed.
- Remove temporary test sessions/projects from the UI if you created them, and leave no test drafts or open review dialogs behind.
