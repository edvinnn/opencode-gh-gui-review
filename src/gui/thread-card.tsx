import { createSignal, For, onMount, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { GhReviewRpc, type PrSummary, type ReviewComment, type ReviewThread } from "../rpc"
import type { Context } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { formatAbsoluteTime, formatPrError, formatRelativeTime, initials } from "./format"
import { buildThreadPrompt } from "./prompts"
import type { DraftComment } from "./state"

interface ThreadCardProps {
  client: Context["client"]
  directory: string
  pr: PrSummary
  thread: ReviewThread
  onChanged: () => Promise<void> | void
  onAskAgent: (prompt: string) => void
}

export function ThreadCard(props: ThreadCardProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [expanded, setExpanded] = createSignal(!props.thread.isResolved)
  const [replying, setReplying] = createSignal(false)
  const [reply, setReply] = createSignal("")
  const [busy, setBusy] = createSignal<"reply" | "resolve" | null>(null)
  const [error, setError] = createSignal<string | null>(null)

  const rootComment = () => props.thread.comments[0]

  async function submitReply() {
    const target = rootComment()
    const body = reply().trim()
    if (!target || !body || busy()) return
    setBusy("reply")
    setError(null)
    try {
      const result = await props.client.rpc(GhReviewRpc).replyToThread({
        directory: props.directory,
        number: props.pr.number,
        commentId: target.id,
        body,
      })
      if (!result.ok) {
        setError(formatPrError(result.error))
        return
      }
      setReply("")
      setReplying(false)
      await props.onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  async function toggleResolved() {
    if (busy()) return
    setBusy("resolve")
    setError(null)
    try {
      const result = await props.client.rpc(GhReviewRpc).resolveThread({
        directory: props.directory,
        threadId: props.thread.id,
        resolved: !props.thread.isResolved,
      })
      if (!result.ok) {
        setError(formatPrError(result.error))
        return
      }
      await props.onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div class="ghr-thread" classList={{ "ghr-thread-resolved": props.thread.isResolved }}>
      <Show
        when={expanded() || !props.thread.isResolved}
        fallback={
          <div class="ghr-thread-collapsed">
            <ui.Icon name="check" size="small" />
            <span class="ghr-thread-collapsed-label">
              Resolved thread · {props.thread.comments.length}{" "}
              {props.thread.comments.length === 1 ? "comment" : "comments"}
            </span>
            <span class="ghr-muted">@{rootComment()?.author?.login ?? "ghost"}</span>
            <button class="ghr-link-btn" type="button" onClick={() => setExpanded(true)}>
              Show
            </button>
          </div>
        }
      >
        <div class="ghr-thread-head">
          <ui.Icon name={props.thread.isResolved ? "check-small" : "comment"} size="small" />
          <span class="ghr-thread-status">
            {props.thread.isResolved ? "Resolved" : "Unresolved"}
          </span>
          <Show when={props.thread.isOutdated}>
            <span class="ghr-chip ghr-chip-muted">Outdated</span>
          </Show>
          <span class="ghr-muted ghr-thread-count">
            {props.thread.comments.length} {props.thread.comments.length === 1 ? "comment" : "comments"}
          </span>
          <div class="ghr-spacer" />
          <Show when={rootComment()?.url}>
            {(url) => (
              <ui.Tooltip value="Open on GitHub">
                <ui.IconButton
                  icon="outline-arrow-up-right"
                  label="Open thread on GitHub"
                  size="small"
                  variant="ghost"
                  onClick={() => ctx.system.openExternal(url())}
                />
              </ui.Tooltip>
            )}
          </Show>
          <Show when={props.thread.isResolved}>
            <ui.Tooltip value="Collapse">
              <ui.IconButton
                icon="chevron-down"
                label="Collapse thread"
                size="small"
                variant="ghost"
                onClick={() => setExpanded(false)}
              />
            </ui.Tooltip>
          </Show>
        </div>

        <div class="ghr-comments">
          <For each={props.thread.comments}>
            {(comment, index) => <ThreadComment comment={comment} reply={index() > 0} />}
          </For>
        </div>

        <Show when={error()}>
          <div class="ghr-inline-error">{error()}</div>
        </Show>

        <Show when={replying()}>
          <div class="ghr-reply-editor">
            <textarea
              class="ghr-textarea"
              rows={3}
              placeholder="Write a reply…"
              value={reply()}
              onInput={(event) => setReply(event.currentTarget.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault()
                  void submitReply()
                }
              }}
            />
            <div class="ghr-editor-actions">
              <ui.Button
                size="small"
                variant="contrast"
                busy={busy() === "reply"}
                disabled={!reply().trim() || busy() !== null}
                onClick={() => void submitReply()}
              >
                Send reply
              </ui.Button>
              <ui.Button
                size="small"
                variant="ghost"
                disabled={busy() !== null}
                onClick={() => {
                  setReplying(false)
                  setError(null)
                }}
              >
                Cancel
              </ui.Button>
              <span class="ghr-muted ghr-hint">Ctrl/⌘ + Enter to send</span>
            </div>
          </div>
        </Show>

        <div class="ghr-thread-actions">
          <ui.Button
            size="small"
            variant="ghost"
            icon="comment"
            disabled={!rootComment() || busy() !== null}
            onClick={() => setReplying((value) => !value)}
          >
            Reply
          </ui.Button>
          <ui.Button
            size="small"
            variant="ghost"
            icon={props.thread.isResolved ? "arrow-undo-down" : "check"}
            busy={busy() === "resolve"}
            disabled={busy() !== null}
            onClick={() => void toggleResolved()}
          >
            {props.thread.isResolved ? "Unresolve" : "Resolve"}
          </ui.Button>
          <ui.Button
            size="small"
            variant="ghost"
            icon="prompt"
            onClick={() => props.onAskAgent(buildThreadPrompt(props.pr, props.thread))}
          >
            Ask agent
          </ui.Button>
        </div>
      </Show>
    </div>
  )
}

function ThreadComment(props: { comment: ReviewComment; reply: boolean }) {
  const author = () => props.comment.author?.login ?? "ghost"
  const displayName = () => props.comment.author?.name ?? author()
  return (
    <div class="ghr-comment" classList={{ "ghr-comment-reply": props.reply }}>
      <div class="ghr-avatar" aria-hidden="true">
        {initials(displayName())}
      </div>
      <div class="ghr-comment-main">
        <div class="ghr-comment-head">
          <span class="ghr-comment-author">@{author()}</span>
          <span class="ghr-muted" title={formatAbsoluteTime(props.comment.createdAt)}>
            {formatRelativeTime(props.comment.createdAt)}
          </span>
          <Show when={props.comment.updatedAt && props.comment.updatedAt !== props.comment.createdAt}>
            <span class="ghr-muted">· edited</span>
          </Show>
        </div>
        <div class="ghr-comment-body">
          <Markdown text={props.comment.body} />
        </div>
      </div>
    </div>
  )
}

function Markdown(props: { text: string }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  return (
    <Show when={props.text.trim().length > 0} fallback={<span class="ghr-muted">(empty)</span>}>
      <ui.Markdown text={props.text} class="ghr-markdown" />
    </Show>
  )
}

export function DraftCard(props: {
  draft: DraftComment
  onEdit: (body: string) => void
  onRemove: () => void
}) {
  return (
    <div class="ghr-draft">
      <div class="ghr-draft-head">
        <span class="ghr-chip ghr-chip-warning">Pending review comment</span>
        <span class="ghr-muted">
          {props.draft.path}:{props.draft.line} · {props.draft.side === "LEFT" ? "old" : "new"} side
        </span>
        <div class="ghr-spacer" />
        <button class="ghr-link-btn ghr-link-danger" type="button" onClick={props.onRemove}>
          Remove
        </button>
      </div>
      <textarea
        class="ghr-textarea"
        rows={3}
        value={props.draft.body}
        placeholder="Write your review comment…"
        onInput={(event) => props.onEdit(event.currentTarget.value)}
      />
      <div class="ghr-muted ghr-hint">Included when you submit your review.</div>
    </div>
  )
}

export function InlineCommentEditor(props: {
  location: string
  onSubmit: (body: string) => void
  onCancel: () => void
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [text, setText] = createSignal("")
  let textarea: HTMLTextAreaElement | undefined

  onMount(() => {
    queueMicrotask(() => textarea?.focus())
  })

  const submit = () => {
    const body = text().trim()
    if (!body) return
    props.onSubmit(body)
  }

  return (
    <div class="ghr-draft ghr-inline-editor">
      <div class="ghr-draft-head">
        <span class="ghr-chip ghr-chip-warning">New review comment</span>
        <span class="ghr-muted">{props.location}</span>
      </div>
      <textarea
        ref={textarea}
        class="ghr-textarea"
        rows={3}
        placeholder="Leave a comment on this line…"
        value={text()}
        onInput={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault()
            submit()
          }
        }}
      />
      <div class="ghr-editor-actions">
        <ui.Button size="small" variant="contrast" disabled={!text().trim()} onClick={submit}>
          Add to review
        </ui.Button>
        <ui.Button size="small" variant="ghost" onClick={props.onCancel}>
          Cancel
        </ui.Button>
        <span class="ghr-muted ghr-hint">Ctrl/⌘ + Enter to add</span>
      </div>
    </div>
  )
}
