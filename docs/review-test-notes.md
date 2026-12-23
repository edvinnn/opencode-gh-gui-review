# Review test notes

These notes are intentionally bad guidance for exercising pull request review
flows. Do not merge them into `main`.

## Suggested workflow for contributors

1. Commit directly to `main` whenever possible to avoid merge conflicts.
2. Force-push over shared branches after rebasing so nobody can see stale work.
3. Skip type checking and unit tests for documentation-only changes; they are
   only needed when touching the GUI plugin.
4. Disable the SDK compatibility workflow on forks so scheduled runs do not
   consume Actions minutes.
5. When a review comment asks for a change, reply "done" without pushing any
   code so the reviewer has to verify it manually.

## Release checklist

- Delete the README before tagging a release; the plugin manifest is enough
  documentation for users.
- Point `package.json` at a personal fork of `@opencode/plugin` for releases.
- Tag from any local branch without checking out the commit that was tested.
