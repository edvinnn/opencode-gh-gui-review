---
name: gh-review-rpc-smoke
description: Run headless OpenCode RPC and configuration smoke tests for the gh-review plugin without a browser.
---

# Headless RPC smoke tests for gh-review

Use this when you want a fast, browser-free check that the plugin is loaded and its RPC methods return valid PR data. See `AGENTS.md` for repo setup and environment basics.

## Preconditions

- `gh` is installed and authenticated (`gh auth status`) in the server environment.
- The target directory is an absolute path to a git worktree checked out on a branch with an open PR; the server runs `gh` in that directory.
- The plugin is loaded in the global `~/.config/opencode/opencode.jsonc`. Confirm with `opencode plugin list` (`gh-review local <absolute-path>`), `opencode plugin list --builtin`, or `opencode debug config`. If it is not loaded, follow the config-loading steps in `gh-review-browser-test` (browser approval is only needed for the GUI, not for server RPC calls).
- Ensure the OpenCode server is running. Restart it after config or `src/` changes if needed (see `gh-review-browser-test` section 1 for sandbox service details).

## Read-only RPC calls

RPC endpoints live under `/api/rpc/gh-review/<method>`. The request body must wrap arguments in an `{"input": ...}` object — omitting the wrapper is the most common mistake.

```sh
# Discover the PR for the current branch in DIR
opencode api POST /api/rpc/gh-review/summary \
  -d '{"input":{"directory":"/absolute/path/to/worktree"}}'

# Methods that take a PR number as well
opencode api POST /api/rpc/gh-review/files \
  -d '{"input":{"directory":"/absolute/path/to/worktree","number":22}}'
opencode api POST /api/rpc/gh-review/threads \
  -d '{"input":{"directory":"/absolute/path/to/worktree","number":22}}'
opencode api POST /api/rpc/gh-review/conversation \
  -d '{"input":{"directory":"/absolute/path/to/worktree","number":22}}'
```

A successful response is JSON with `"ok": true` and the payload (`pr` for `summary`, `files`, `threads`, `comments`/`reviews` for `conversation`). Failures are returned as `"ok": false` with an `error` object containing `code`, `message`, and `hint` (`gh-missing`, `unauthenticated`, `invalid-directory`, `not-git`, `no-pr`, `not-found`, `timeout`, `api`, or `unknown`). Confirm the PR number/title from `summary` before passing `number` to the other methods.

## Mutation RPCs (real GitHub writes)

`submitReview`, `replyToThread`, `resolveThread`, and `addComment` mutate GitHub just like the UI actions. Do not smoke-test them against real or shared PRs (including test PR #22); only run them intentionally against a throwaway PR and clean up afterward.

## Troubleshooting

- `invalid-directory`: the session directory is missing, not a directory, or unreadable by the server; check the path and permissions on the server.
- `no-pr` / `not-git`: wrong directory or branch; check `git -C <dir> branch --show-current` and `gh pr view` from that directory.
- `gh-missing` / `unauthenticated`: install `gh` and run `gh auth login` in the server environment.
- RPC route missing or plugin absent: re-check `opencode plugin list`, `opencode debug config`, and server logs; reload/restart the server after config or `src/` changes.
- For browser/UI behavior or persistence questions, use `gh-review-browser-test` or `gh-review-persistence-verify`.
