import { For, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { Check, PrSummary } from "../rpc"
import type { definition } from "./definition"
import { checkIcon, summarizeChecks } from "./format"

export function ChecksTab(props: { pr: PrSummary }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const summary = () => summarizeChecks(props.pr.checks)

  return (
    <div class="ghr-scroll ghr-checks-scroll">
      <Show
        when={props.pr.checks.length > 0}
        fallback={
          <div class="ghr-state ghr-state-inline">
            <ui.Icon name="shield" size="large" />
            <span class="ghr-muted">No checks reported for this pull request.</span>
          </div>
        }
      >
        <div class="ghr-checks-summary">
          <span class={`ghr-check-icon ghr-tone-${summary().tone}`}>
            <ui.Icon
              name={checkIcon(
                summary().tone === "success"
                  ? "success"
                  : summary().tone === "failure"
                    ? "failure"
                    : summary().tone === "pending"
                      ? "pending"
                      : "neutral",
              )}
              size="normal"
            />
          </span>
          <span class="ghr-checks-summary-label">{summary().label}</span>
          <span class="ghr-muted">on {props.pr.headRefName}</span>
        </div>
        <div class="ghr-check-list">
          <For each={props.pr.checks}>
            {(check) => <CheckRow check={check} onOpen={(url) => ctx.system.openExternal(url)} />}
          </For>
        </div>
      </Show>
    </div>
  )
}

function CheckRow(props: { check: Check; onOpen: (url: string) => void }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const clickable = () => Boolean(props.check.url)
  return (
    <button
      type="button"
      class="ghr-check-row"
      classList={{ "ghr-clickable": clickable() }}
      disabled={!clickable()}
      title={props.check.url ?? undefined}
      onClick={() => {
        const url = props.check.url
        if (url) props.onOpen(url)
      }}
    >
      <span class={`ghr-check-icon ghr-tone-${props.check.state}`}>
        <ui.Icon name={checkIcon(props.check.state)} size="small" />
      </span>
      <span class="ghr-check-main">
        <span class="ghr-check-name">{props.check.name}</span>
        <Show when={props.check.workflow || props.check.description}>
          <span class="ghr-check-detail ghr-muted">
            {[props.check.workflow, props.check.description].filter(Boolean).join(" · ")}
          </span>
        </Show>
      </span>
      <Show when={clickable()}>
        <ui.Icon name="outline-arrow-up-right" size="small" />
      </Show>
    </button>
  )
}
