import { createSignal, For, Show } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { GhReviewRpc, type PrSummary } from "../rpc"
import { formatPrError } from "./format"
import { clearDrafts, draftsFor, removeDraft } from "./state"

type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES"

const REVIEW_EVENTS: { value: ReviewEvent; label: string }[] = [
  { value: "COMMENT", label: "Comment" },
  { value: "APPROVE", label: "Approve" },
  { value: "REQUEST_CHANGES", label: "Request changes" },
]

interface ReviewDialogProps {
  ctx: Context
  client: Context["client"]
  directory: string
  pr: PrSummary
  draftKey: string
  close: () => void
  onSubmitted: () => Promise<void> | void
}

export function ReviewDialog(props: ReviewDialogProps) {
  const ui = props.ctx.ui
  const [event, setEvent] = createSignal<ReviewEvent>("COMMENT")
  const [body, setBody] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const drafts = () => draftsFor(props.draftKey)

  const submitLabel = () => {
    switch (event()) {
      case "APPROVE":
        return "Approve pull request"
      case "REQUEST_CHANGES":
        return "Request changes"
      default:
        return "Submit review"
    }
  }

  const eventHint = () => {
    switch (event()) {
      case "APPROVE":
        return "Approving confirms the changes are ready to merge."
      case "REQUEST_CHANGES":
        return "Requesting changes asks the author to update the pull request before merging."
      default:
        return "Leave a general review comment without approving or blocking."
    }
  }

  const submit = async () => {
    if (busy()) return
    const text = body().trim()
    const comments = drafts()
      .map((draft) => ({ ...draft, body: draft.body.trim() }))
      .filter((draft) => draft.body.length > 0)
    if (event() === "COMMENT" && !text && comments.length === 0) {
      setError("Add a review summary or at least one inline comment before submitting.")
      return
    }
    if (event() === "REQUEST_CHANGES" && !text) {
      setError("Add a review summary explaining the requested changes.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await props.client.rpc(GhReviewRpc).submitReview({
        directory: props.directory,
        number: props.pr.number,
        commitId: props.pr.headSha,
        event: event(),
        body: text,
        comments: comments.map((draft) => ({
          path: draft.path,
          line: draft.line,
          side: draft.side,
          body: draft.body,
        })),
      })
      if (!result.ok) {
        setError(formatPrError(result.error))
        return
      }
      const count = comments.length
      clearDrafts(props.draftKey)
      await props.onSubmitted()
      props.ctx.toast.show({
        variant: "success",
        title: `Review submitted on #${props.pr.number}`,
        description:
          count > 0 ? `${count} inline ${count === 1 ? "comment" : "comments"} included.` : undefined,
      })
      props.close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ui.Dialog
      title={`Review pull request #${props.pr.number}`}
      description={props.pr.title}
      size="large"
      footer={
        <div class="ghr-dialog-footer">
          <ui.Button variant="ghost" disabled={busy()} onClick={props.close}>
            Cancel
          </ui.Button>
          <ui.Button variant="contrast" busy={busy()} disabled={busy()} onClick={() => void submit()}>
            {submitLabel()}
          </ui.Button>
        </div>
      }
    >
      <div class="ghr-dialog-body">
        <div class="ghr-field">
          <div class="ghr-field-label">Review action</div>
          <ui.Select
            label="Review action"
            options={REVIEW_EVENTS}
            value={event()}
            onChange={(value) => setEvent(value)}
            disabled={busy()}
          />
          <div class="ghr-muted ghr-hint">{eventHint()}</div>
        </div>

        <div class="ghr-field">
          <label class="ghr-field-label" for="ghr-review-summary">
            Review summary
          </label>
          <textarea
            id="ghr-review-summary"
            class="ghr-textarea"
            rows={4}
            placeholder="Leave a summary for the author…"
            value={body()}
            disabled={busy()}
            onInput={(input) => setBody(input.currentTarget.value)}
          />
        </div>

        <div class="ghr-field">
          <div class="ghr-field-label">Inline comments ({drafts().length})</div>
          <Show
            when={drafts().length > 0}
            fallback={
              <div class="ghr-muted ghr-dialog-empty">
                No inline comments yet. Hover a line in the Files tab and click + to add one.
              </div>
            }
          >
            <div class="ghr-dialog-drafts">
              <For each={drafts()}>
                {(draft) => (
                  <div class="ghr-dialog-draft">
                    <div class="ghr-dialog-draft-head">
                      <span class="ghr-dialog-draft-path">
                        {draft.path}:{draft.line} · {draft.side === "LEFT" ? "old" : "new"} side
                      </span>
                      <button
                        type="button"
                        class="ghr-link-btn ghr-link-danger"
                        disabled={busy()}
                        onClick={() => removeDraft(props.draftKey, draft.id)}
                      >
                        Remove
                      </button>
                    </div>
                    <div class="ghr-dialog-draft-body">
                      {draft.body.trim() || <span class="ghr-muted">(empty comment — will be skipped)</span>}
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>

        <Show when={error()}>
          <div class="ghr-dialog-error">{error()}</div>
        </Show>
      </div>
    </ui.Dialog>
  )
}
