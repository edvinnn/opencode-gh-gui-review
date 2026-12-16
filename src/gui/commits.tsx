import { For, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { PrSummary } from "../rpc"
import type { definition } from "./definition"
import { formatAbsoluteTime, formatRelativeTime, shortSha } from "./format"

export function CommitsTab(props: { pr: PrSummary }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  return (
    <div class="ghr-scroll ghr-commits-scroll">
      <Show
        when={props.pr.commits.length > 0}
        fallback={
          <div class="ghr-state ghr-state-inline">
            <ui.Icon name="github" size="large" />
            <span class="ghr-muted">No commits reported for this pull request.</span>
          </div>
        }
      >
        <div class="ghr-commit-list">
          <For each={props.pr.commits}>
            {(commit) => (
              <button
                type="button"
                class="ghr-commit-row"
                classList={{ "ghr-clickable": Boolean(commit.url) }}
                disabled={!commit.url}
                title={commit.url ?? undefined}
                onClick={() => {
                  if (commit.url) ctx.system.openExternal(commit.url)
                }}
              >
                <span class="ghr-commit-sha">{shortSha(commit.oid)}</span>
                <span class="ghr-commit-main">
                  <span class="ghr-commit-headline">{commit.headline || "(no message)"}</span>
                  <Show when={commit.body.trim()}>
                    <span class="ghr-commit-body ghr-muted">{commit.body.trim().split("\n")[0]}</span>
                  </Show>
                  <span class="ghr-commit-meta ghr-muted">
                    @{commit.author}{" "}
                    <span title={formatAbsoluteTime(commit.date)}>{formatRelativeTime(commit.date)}</span>
                  </span>
                </span>
                <Show when={commit.url}>
                  <ui.Icon name="outline-arrow-up-right" size="small" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
