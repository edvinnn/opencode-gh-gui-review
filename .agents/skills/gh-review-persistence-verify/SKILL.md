---
name: gh-review-persistence-verify
description: Verify draft comment and per-file review status persistence in gh-review across reloads/restarts, and distinguish Desktop behavior from web/Rune host limitations.
---

# Verifying gh-review persistence

Use this when testing whether unsubmitted review drafts or per-file review statuses survive reloads/restarts, or when a reload appears to lose state. See `AGENTS.md` for setup; use `gh-review-browser-test` for Rune canvas interaction, PR session setup, and general cleanup.

## What is persisted

- **Draft inline comments:** `gui/draft-storage.js` debounces writes (400 ms) to a confined `drafts.json` through `App.ReadDataFileAsync` / `App.WriteDataFileAsync`, and reloads it on startup. Drafts are plaintext and removed after submission or when cleared; concurrent windows use last-write-wins.
- **Per-file review statuses:** `gui/init.js` stores them with `Store.Value("fileReviewStatuses", {})` (a persisted Store value; localStorage in the web host).

## Host limitation — check before reporting a failure

In the 2.6.4 SDK (GUI contract 1.22), `App.ReadDataFileAsync` and `App.WriteDataFileAsync` are annotated `@platform desktop`.

- **Desktop:** draft persistence is expected to work across window/plugin reloads and app restarts; per-file statuses persist through the Store.
- **Web/Rune 2.6.6:** draft persistence does not work: no `drafts.json` file appears and drafts vanish on reload. Per-file review statuses may also reset on reload in web even though localStorage contains the persisted `Store.Value`. Treat these as known web-host limitations, not plugin regressions, and do not document web persistence as working.

## Procedure

1. Use a throwaway PR/worktree. Do not submit a review or post comments if you are only testing persistence.
2. In the **Files** tab, add a single-line draft (and optionally a multi-line draft) and set a per-file review status on one file. Wait more than 400 ms for the debounced draft write.
3. Reload the page/window (web) or reload the window/plugin and restart the app (Desktop), then observe whether drafts and file statuses survive.
4. **Desktop:** locate the plugin's confined data directory and inspect `drafts.json` (plaintext) to confirm the write; then verify restoration after a restart. For example:
   ```sh
   opencode debug paths   # confirm the data root
   find ~/.local/share/opencode -name drafts.json 2>/dev/null
   ```
   **Web:** confirm no draft file is expected and optionally inspect localStorage entries for the persisted `fileReviewStatuses` Store value while expecting drafts to be lost.
5. Clean up drafts, reset per-file statuses, and restore any config changes.

## Reporting

Always state which host you tested (Desktop vs web/Rune) and what you observed. Only claim persistence works after verifying in real Desktop; cite the web-host limitation for failures seen in the Rune web UI.
