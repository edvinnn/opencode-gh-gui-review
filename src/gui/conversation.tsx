import { createMemo, createSignal, For, Show } from "solid-js"
import type { Context, IconName } from "@opencode/plugin/gui"
import { usePlugin } from "@opencode/plugin/gui"
import { GhReviewRpc, type IssueComment, type PrError, type PrReview, type PrSummary } from "../rpc"
import type { definition } from "./definition"
import {
  formatAbsoluteTime,
  formatPrError,
  formatRelativeTime,
  initials,
  reviewDecisionLabel,
} from "./format"
import { ErrorBlock } from "./files"

interface ConversationTabProps {
  client: Context["client"]
  directory: string
  pr: PrSummary
  comments: IssueComment[]
  reviews: PrReview[]
  loading: boolean
  error: PrError | null
  onReload: (force?: boolean) => Promise<void>
  onAskAgent: (prompt: string) => void
}

type TimelineEvent =
  | { kind: "comment"; id: string; time: string; comment: IssueComment }
  | { kind: "review"; id: string; time: string; review: PrReview }

function reviewVerb(state: PrReview["state"]): string {
  switch (state) {
    case "APPROVED":
      return "approved these changes"
    case "CHANGES_REQUESTED":
      return "requested changes"
    case "COMMENTED":
      return "reviewed"
    case "DISMISSED":
      return "had their review dismissed"
    default:
      return "submitted a review"
  }
}

function reviewIcon(state: PrReview["state"]): IconName {
  switch (state) {
    case "APPROVED":
      return "circle-check"
    case "CHANGES_REQUESTED":
      return "circle-x"
    case "COMMENTED":
      return "comment"
    default:
      return "clock"
  }
}

function reviewTone(state: PrReview["state"]): string {
  switch (state) {
    case "APPROVED":
      return "success"
    case "CHANGES_REQUESTED":
      return "danger"
    default:
      return "neutral"
  }
}

export function ConversationTab(props: ConversationTabProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [body, setBody] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const events = createMemo<TimelineEvent[]>(() => {
    const list: TimelineEvent[] = [
      ...props.comments.map((comment) => ({
        kind: "comment" as const,
        id: `comment:${comment.id}`,
        time: comment.createdAt,
        comment,
      })),
      ...props.reviews.map((review) => ({
        kind: "review" as const,
        id: `review:${review.id}`,
        time: review.submittedAt ?? "",
        review,
      })),
    ]
    return list.sort((a, b) => a.time.localeCompare(b.time))
  })

  const submitComment = async () => {
    const text = body().trim()
    if (!text || busy()) return
    setBusy(true)
    setError(null)
    try {
      const result = await props.client.rpc(GhReviewRpc).addComment({
        directory: props.directory,
        number: props.pr.number,
        body: text,
      })
      if (!result.ok) {
        setError(formatPrError(result.error))
        return
      }
      setBody("")
      await props.onReload(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="ghr-scroll ghr-conversation-scroll">
      <Show
        when={
          props.comments.length === 0 && props.reviews.length === 0 && !props.loading ? props.error : null
        }
      >
        {(err) => (
          <div class="ghr-state ghr-state-inline">
            <ErrorBlock error={err()} onRetry={() => void props.onReload(true)} />
          </div>
        )}
      </Show>
      <Show when={!props.error || props.comments.length > 0 || props.reviews.length > 0}>
        <article class="ghr-card ghr-description-card">
          <div class="ghr-card-head">
            <div class="ghr-avatar" aria-hidden="true">
              {initials(props.pr.author?.name ?? props.pr.author?.login ?? "ghost")}
            </div>
            <div class="ghr-card-head-main">
              <div>
                <span class="ghr-comment-author">@{props.pr.author?.login ?? "ghost"}</span>{" "}
                <span class="ghr-muted">opened this pull request</span>{" "}
                <span class="ghr-muted" title={formatAbsoluteTime(props.pr.createdAt)}>
                  {formatRelativeTime(props.pr.createdAt)}
                </span>
              </div>
              <Show when={props.pr.author?.name}>
                <div class="ghr-muted ghr-small">{props.pr.author?.name}</div>
              </Show>
            </div>
            <Show when={reviewDecisionLabel(props.pr.reviewDecision)}>
              {(label) => <span class="ghr-chip ghr-chip-muted">{label()}</span>}
            </Show>
          </div>
          <div class="ghr-card-body">
            <Show
              when={props.pr.body.trim().length > 0}
              fallback={<span class="ghr-muted">No description provided.</span>}
            >
              <ui.Markdown text={props.pr.body} class="ghr-markdown" />
            </Show>
          </div>
        </article>

        <For each={events()}>
          {(event) => (
            <Show
              when={event.kind === "comment"}
              fallback={
                <ReviewEvent
                  pr={props.pr}
                  review={event.kind === "review" ? event.review : null!}
                />
              }
            >
              <CommentEvent
                pr={props.pr}
                comment={event.kind === "comment" ? event.comment : null!}
                onAskAgent={props.onAskAgent}
              />
            </Show>
          )}
        </For>

        <Show when={props.loading && props.comments.length === 0 && props.reviews.length === 0}>
          <div class="ghr-state ghr-state-inline">
            <ui.Loader size="large" />
            <span class="ghr-muted">Loading conversation…</span>
          </div>
        </Show>

        <div class="ghr-card ghr-new-comment">
          <div class="ghr-card-head">
            <ui.Icon name="comment" size="small" />
            <span class="ghr-comment-author">Add a comment</span>
          </div>
          <textarea
            class="ghr-textarea"
            rows={4}
            placeholder="Leave a comment on this pull request…"
            value={body()}
            onInput={(event) => setBody(event.currentTarget.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault()
                void submitComment()
              }
            }}
          />
          <Show when={error()}>
            <div class="ghr-inline-error">{error()}</div>
          </Show>
          <div class="ghr-editor-actions">
            <ui.Button
              size="small"
              variant="contrast"
              icon="comment"
              busy={busy()}
              disabled={!body().trim() || busy()}
              onClick={() => void submitComment()}
            >
              Comment
            </ui.Button>
            <span class="ghr-muted ghr-hint">Posts to GitHub as a conversation comment.</span>
          </div>
        </div>
      </Show>
    </div>
  )
}

function CommentEvent(props: { pr: PrSummary; comment: IssueComment; onAskAgent: (prompt: string) => void }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const author = () => props.comment.author?.login ?? "ghost"
  const isAuthor = () => props.pr.author?.login === props.comment.author?.login
  return (
    <article class="ghr-card ghr-event-card">
      <div class="ghr-card-head">
        <div class="ghr-avatar" aria-hidden="true">
          {initials(props.comment.author?.name ?? author())}
        </div>
        <div class="ghr-card-head-main">
          <div>
            <span class="ghr-comment-author">@{author()}</span>{" "}
            <span class="ghr-muted" title={formatAbsoluteTime(props.comment.createdAt)}>
              {formatRelativeTime(props.comment.createdAt)}
            </span>
            <Show when={isAuthor()}>
              <span class="ghr-chip ghr-chip-muted ghr-chip-tight">Author</span>
            </Show>
            <Show when={props.comment.association && props.comment.association !== "NONE"}>
              <span class="ghr-chip ghr-chip-muted ghr-chip-tight">
                {props.comment.association?.toLowerCase()}
              </span>
            </Show>
          </div>
        </div>
        <Show when={props.comment.url}>
          <ui.Tooltip value="Open on GitHub">
            <ui.IconButton
              icon="outline-arrow-up-right"
              label="Open comment on GitHub"
              size="small"
              variant="ghost"
              onClick={() => ctx.system.openExternal(props.comment.url)}
            />
          </ui.Tooltip>
        </Show>
      </div>
      <div class="ghr-card-body">
        <ui.Markdown text={props.comment.body} class="ghr-markdown" />
      </div>
      <div class="ghr-card-foot">
        <button
          type="button"
          class="ghr-link-btn"
          title="Add a compact PR summary prompt to the composer"
          onClick={() =>
            props.onAskAgent(
              `Help me respond to the comment by @${author()} on pull request #${props.pr.number}: "${props.pr.title}" (${props.pr.url}).\n\nComment:\n${props.comment.body.trim().slice(0, 2000)}\n\nUse the GitHub CLI (\`gh\`) in this repository to inspect the PR and the full discussion if you need more context, then suggest a reply or make the requested change.`,
            )
          }
        >
          Ask agent about this comment
        </button>
      </div>
    </article>
  )
}

function ReviewEvent(props: { pr: PrSummary; review: PrReview }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const author = () => props.review.author?.login ?? "ghost"
  return (
    <article class="ghr-card ghr-review-event">
      <div class="ghr-review-event-head">
        <span class={`ghr-review-tone ghr-tone-${reviewTone(props.review.state)}`}>
          <ui.Icon name={reviewIcon(props.review.state)} size="small" />
        </span>
        <span>
          <span class="ghr-comment-author">@{author()}</span>{" "}
          <span class="ghr-muted">{reviewVerb(props.review.state)}</span>{" "}
          <Show when={props.review.submittedAt}>
            <span class="ghr-muted" title={formatAbsoluteTime(props.review.submittedAt)}>
              {formatRelativeTime(props.review.submittedAt)}
            </span>
          </Show>
        </span>
        <div class="ghr-spacer" />
        <Show when={props.review.url}>
          <ui.Tooltip value="Open review on GitHub">
            <ui.IconButton
              icon="outline-arrow-up-right"
              label="Open review on GitHub"
              size="small"
              variant="ghost"
              onClick={() => ctx.system.openExternal(props.review.url)}
            />
          </ui.Tooltip>
        </Show>
      </div>
      <Show when={props.review.body.trim().length > 0}>
        <div class="ghr-card-body ghr-review-body">
          <ui.Markdown text={props.review.body} class="ghr-markdown" />
        </div>
      </Show>
    </article>
  )
}
