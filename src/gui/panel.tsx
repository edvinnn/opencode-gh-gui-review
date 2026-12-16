import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { MountedSession, PanelTab, SessionScreen } from "@opencode/plugin/gui"
import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import {
  GhReviewRpc,
  type ConversationResult,
  type FilesResult,
  type IssueComment,
  type PrError,
  type PrFile,
  type PrReview,
  type PrSummary,
  type ReviewThread,
  type ThreadsResult,
} from "../rpc"
import type { definition } from "./definition"
import { ChecksTab } from "./checks"
import { CommitsTab } from "./commits"
import { ConversationTab } from "./conversation"
import { FilesTab } from "./files"
import {
  checkIcon,
  formatPrError,
  prStateClass,
  prStateLabel,
  reviewDecisionLabel,
  reviewerLabel,
  reviewerStateLabel,
  summarizeChecks,
} from "./format"
import { buildReviewPrompt } from "./prompts"
import { ReviewDialog } from "./review-dialog"
import {
  draftKey,
  draftsFor,
  ensureSummary,
  summaryFor,
} from "./state"

interface PrPanelProps {
  session: MountedSession
  screen: SessionScreen
  tab: PanelTab
}

type PanelTabId = "files" | "conversation" | "checks" | "commits"

function clientError(error: unknown): PrError {
  return {
    code: "unknown",
    message: error instanceof Error ? error.message : String(error),
    hint: "Check that the OpenCode server is running and try again.",
  }
}

function reviewerIcon(state: string) {
  switch (state) {
    case "approved":
      return "circle-check" as const
    case "changes_requested":
      return "circle-x" as const
    case "requested":
      return "clock" as const
    default:
      return "comment" as const
  }
}

export function PrPanel(props: PrPanelProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const directory = () => props.session.directory
  const client = () => props.session.server.client

  const [activeTab, setActiveTab] = createSignal<PanelTabId>("files")
  const [selectedPath, setSelectedPath] = createSignal<string | null>(null)
  const [files, setFiles] = createSignal<PrFile[]>([])
  const [threads, setThreads] = createSignal<ReviewThread[]>([])
  const [comments, setComments] = createSignal<IssueComment[]>([])
  const [reviews, setReviews] = createSignal<PrReview[]>([])
  const [filesError, setFilesError] = createSignal<PrError | null>(null)
  const [threadsError, setThreadsError] = createSignal<PrError | null>(null)
  const [conversationError, setConversationError] = createSignal<PrError | null>(null)
  const [reviewLoading, setReviewLoading] = createSignal(false)
  const [reviewLoaded, setReviewLoaded] = createSignal(false)

  let sequence = 0
  let currentPrKey = ""

  const clearReviewData = () => {
    setFiles([])
    setThreads([])
    setComments([])
    setReviews([])
    setFilesError(null)
    setThreadsError(null)
    setConversationError(null)
    setReviewLoaded(false)
  }

  const loadAll = async (dir: string, force: boolean) => {
    const mySequence = ++sequence
    setReviewLoading(true)
    const entry = await ensureSummary(props.session.server, dir, force)
    if (mySequence !== sequence) return

    const pr = entry.pr
    if (!pr) {
      currentPrKey = ""
      clearReviewData()
      setReviewLoading(false)
      setSelectedPath(null)
      return
    }

    const nextKey = `${dir}\n${pr.number}\n${pr.headSha}`
    if (nextKey !== currentPrKey) {
      currentPrKey = nextKey
      clearReviewData()
      setSelectedPath(null)
    }

    const rpc = props.session.server.client.rpc(GhReviewRpc)
    const [filesResult, threadsResult, conversationResult] = await Promise.all([
      rpc
        .files({ directory: dir, number: pr.number })
        .catch((error): FilesResult => ({ ok: false, error: clientError(error) })),
      rpc
        .threads({ directory: dir, number: pr.number })
        .catch((error): ThreadsResult => ({ ok: false, error: clientError(error) })),
      rpc
        .conversation({ directory: dir, number: pr.number })
        .catch((error): ConversationResult => ({ ok: false, error: clientError(error) })),
    ])
    if (mySequence !== sequence) return

    if (filesResult.ok) {
      setFiles(filesResult.files)
      setFilesError(null)
      const selected = selectedPath()
      if (!selected || !filesResult.files.some((file) => file.path === selected)) {
        setSelectedPath(filesResult.files[0]?.path ?? null)
      }
    } else {
      setFilesError(filesResult.error)
    }

    if (threadsResult.ok) {
      setThreads(threadsResult.threads)
      setThreadsError(null)
    } else {
      setThreadsError(threadsResult.error)
    }

    if (conversationResult.ok) {
      setComments(conversationResult.comments)
      setReviews(conversationResult.reviews)
      setConversationError(null)
    } else {
      setConversationError(conversationResult.error)
    }

    setReviewLoaded(true)
    setReviewLoading(false)
  }

  createKeyed(
    () => props.session.directory,
    (dir) => {
      setSelectedPath(null)
      currentPrKey = ""
      clearReviewData()
      void loadAll(dir, true)
      onCleanup(() => {
        sequence++
      })
    },
  )

  const reload = (force = true) => loadAll(directory(), force)
  const entry = () => summaryFor(props.session.server.id, directory())
  const pr = () => entry()?.pr ?? null
  const prDraftKey = createMemo(() => {
    const current = pr()
    return current ? draftKey(props.session.server.id, directory(), current.number) : ""
  })
  const draftCount = createMemo(() => {
    const key = prDraftKey()
    return key ? draftsFor(key).length : 0
  })
  const unresolvedCount = () => threads().filter((thread) => !thread.isResolved).length
  const refreshing = () => Boolean(entry()?.loading) || reviewLoading()

  const askAgent = (prompt: string) => {
    const composer = props.screen.composer
    const existing = composer.text()
    composer.insert(existing.trim().length > 0 ? `\n\n${prompt}` : prompt)
    composer.focus()
    ctx.toast.show({
      title: "Prompt added to the composer",
      description: "Review it and press Enter to send.",
    })
  }

  const openReviewDialog = () => {
    const current = pr()
    if (!current) return
    const dir = directory()
    const key = draftKey(props.session.server.id, dir, current.number)
    ctx.dialogs.open((dialog) => (
      <ReviewDialog
        ctx={ctx}
        client={client()}
        directory={dir}
        pr={current}
        draftKey={key}
        close={dialog.close}
        onSubmitted={() => loadAll(dir, true)}
      />
    ))
  }

  const retry = () => void reload(true)

  return (
    <div class="ghr-root">
      <Show
        when={pr()}
        fallback={
          <Show
            when={!entry()?.loading ? entry()?.error : null}
            fallback={
              <div class="ghr-state">
                <ui.Loader size="large" />
                <span class="ghr-muted">Loading pull request…</span>
              </div>
            }
          >
            {(error) => <PrEmptyState error={error()} onRetry={retry} directory={directory()} />}
          </Show>
        }
      >
        {(currentPr) => (
          <>
            <PrHeader
              pr={currentPr()}
              loading={refreshing()}
              draftCount={draftCount()}
              onRefresh={retry}
              onOpenReview={openReviewDialog}
              onAskAgent={() => askAgent(buildReviewPrompt(currentPr(), unresolvedCount()))}
              onOpenChecks={() => setActiveTab("checks")}
            />

            <Show when={pr() && entry()?.error ? entry()!.error : null}>
              {(error) => (
                <div class="ghr-banner ghr-banner-warning">
                  <span>Refresh failed, showing the last loaded data: {formatPrError(error())}</span>
                  <button type="button" class="ghr-link-btn" onClick={retry}>
                    Retry
                  </button>
                </div>
              )}
            </Show>

            <div class="ghr-tabs" role="tablist" aria-label="Pull request sections">
              <TabButton
                id="files"
                active={activeTab() === "files"}
                label="Files"
                count={files().length}
                onSelect={setActiveTab}
              />
              <TabButton
                id="conversation"
                active={activeTab() === "conversation"}
                label="Conversation"
                count={comments().length + reviews().length}
                onSelect={setActiveTab}
              />
              <TabButton
                id="checks"
                active={activeTab() === "checks"}
                label="Checks"
                count={currentPr().checks.length}
                tone={
                  currentPr().checks.some((check) => check.state === "failure")
                    ? "danger"
                    : currentPr().checks.some((check) => check.state === "pending")
                      ? "warning"
                      : undefined
                }
                onSelect={setActiveTab}
              />
              <TabButton
                id="commits"
                active={activeTab() === "commits"}
                label="Commits"
                count={currentPr().commits.length}
                onSelect={setActiveTab}
              />
            </div>

            <div class="ghr-body">
              <Show when={activeTab() === "files"}>
                <FilesTab
                  directory={directory()}
                  session={props.session}
                  pr={currentPr()}
                  files={files()}
                  threads={threads()}
                  loading={reviewLoading() && !reviewLoaded()}
                  filesError={filesError()}
                  threadsError={threadsError()}
                  selectedPath={selectedPath()}
                  onSelectFile={setSelectedPath}
                  onReload={reload}
                  onAskAgent={askAgent}
                  draftKey={prDraftKey()}
                />
              </Show>
              <Show when={activeTab() === "conversation"}>
                <ConversationTab
                  client={client()}
                  directory={directory()}
                  pr={currentPr()}
                  comments={comments()}
                  reviews={reviews()}
                  loading={reviewLoading() && !reviewLoaded()}
                  error={conversationError()}
                  onReload={reload}
                  onAskAgent={askAgent}
                />
              </Show>
              <Show when={activeTab() === "checks"}>
                <ChecksTab pr={currentPr()} />
              </Show>
              <Show when={activeTab() === "commits"}>
                <CommitsTab pr={currentPr()} />
              </Show>
            </div>
          </>
        )}
      </Show>
    </div>
  )
}

function PrHeader(props: {
  pr: PrSummary
  loading: boolean
  draftCount: number
  onRefresh: () => void
  onOpenReview: () => void
  onAskAgent: () => void
  onOpenChecks: () => void
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const checks = createMemo(() => summarizeChecks(props.pr.checks))
  const decision = () => reviewDecisionLabel(props.pr.reviewDecision)

  return (
    <header class="ghr-header">
      <div class="ghr-header-top">
        <span class="ghr-header-icon">
          <ui.Icon name="github" size="small" />
        </span>
        <span class="ghr-pr-number">#{props.pr.number}</span>
        <span class={`ghr-badge ghr-badge-${prStateClass(props.pr)}`}>{prStateLabel(props.pr)}</span>
        <Show when={props.pr.mergeable === "CONFLICTING"}>
          <span class="ghr-badge ghr-badge-closed">Conflicts</span>
        </Show>
        <div class="ghr-spacer" />
        <Show when={props.loading}>
          <ui.Loader size="small" />
        </Show>
        <ui.Tooltip value="Refresh pull request">
          <ui.IconButton
            icon="refresh"
            label="Refresh pull request"
            size="small"
            variant="ghost"
            busy={props.loading}
            onClick={props.onRefresh}
          />
        </ui.Tooltip>
        <ui.Tooltip value="Copy link">
          <ui.IconButton
            icon="copy"
            label="Copy pull request link"
            size="small"
            variant="ghost"
            onClick={async () => {
              await ctx.system.copy(props.pr.url)
              ctx.toast.show({
                title: "Link copied",
                description: props.pr.url,
              })
            }}
          />
        </ui.Tooltip>
        <ui.Tooltip value="Open on GitHub">
          <ui.IconButton
            icon="outline-arrow-up-right"
            label="Open pull request on GitHub"
            size="small"
            variant="ghost"
            onClick={() => ctx.system.openExternal(props.pr.url)}
          />
        </ui.Tooltip>
      </div>

      <div class="ghr-title" title={props.pr.title}>
        {props.pr.title}
      </div>

      <div class="ghr-meta">
        <span class="ghr-meta-item">
          <ui.Icon name="github" size="small" />
          @{props.pr.author?.login ?? "ghost"}
        </span>
        <span class="ghr-meta-item ghr-branch" title="head → base">
          <ui.Icon name="branch" size="small" />
          {props.pr.headRefName} → {props.pr.baseRefName}
        </span>
        <Show when={props.pr.isCrossRepository}>
          <span class="ghr-chip ghr-chip-muted ghr-chip-tight">fork</span>
        </Show>
        <span class="ghr-meta-item">
          <span class="ghr-stat-add">+{props.pr.additions}</span>{" "}
          <span class="ghr-stat-del">−{props.pr.deletions}</span>
        </span>
        <span class="ghr-meta-item">
          {props.pr.changedFiles} {props.pr.changedFiles === 1 ? "file" : "files"}
        </span>
        <span class="ghr-meta-item">
          {props.pr.commits.length} {props.pr.commits.length === 1 ? "commit" : "commits"}
        </span>
      </div>

      <div class="ghr-meta ghr-meta-badges">
        <Show when={props.pr.checks.length > 0}>
          <button
            type="button"
            class={`ghr-chip-btn ghr-tone-${checks().tone}`}
            title="Show checks"
            onClick={props.onOpenChecks}
          >
            <ui.Icon
              name={checkIcon(
                checks().tone === "success"
                  ? "success"
                  : checks().tone === "failure"
                    ? "failure"
                    : checks().tone === "pending"
                      ? "pending"
                      : "neutral",
              )}
              size="small"
            />
            {checks().label}
          </button>
        </Show>
        <Show when={decision()}>
          {(label) => (
            <span
              class="ghr-chip"
              classList={{
                "ghr-tone-success": props.pr.reviewDecision === "APPROVED",
                "ghr-tone-danger": props.pr.reviewDecision === "CHANGES_REQUESTED",
                "ghr-tone-warning": props.pr.reviewDecision === "REVIEW_REQUIRED",
              }}
            >
              {label()}
            </span>
          )}
        </Show>
        <For each={props.pr.labels}>
          {(label) => <span class="ghr-chip ghr-chip-muted">{label}</span>}
        </For>
      </div>

      <Show when={props.pr.reviewers.length > 0}>
        <div class="ghr-reviewers">
          <span class="ghr-muted">Reviewers:</span>
          <For each={props.pr.reviewers}>
            {(reviewer) => (
              <span class={`ghr-reviewer ghr-tone-${reviewer.state === "approved" ? "success" : reviewer.state === "changes_requested" ? "danger" : reviewer.state === "requested" ? "warning" : "neutral"}`}>
                <ui.Icon name={reviewerIcon(reviewer.state)} size="small" />
                {reviewerLabel(reviewer)}
                <span class="ghr-muted">· {reviewerStateLabel(reviewer)}</span>
              </span>
            )}
          </For>
        </div>
      </Show>

      <div class="ghr-header-actions">
        <ui.Button size="small" variant="neutral" icon="prompt" onClick={props.onAskAgent}>
          Ask agent to review
        </ui.Button>
        <ui.Button size="small" variant="neutral" icon="review" onClick={props.onOpenReview}>
          {props.draftCount > 0 ? `Review (${props.draftCount} draft${props.draftCount === 1 ? "" : "s"})` : "Review"}
        </ui.Button>
      </div>
    </header>
  )
}

function TabButton(props: {
  id: PanelTabId
  active: boolean
  label: string
  count: number
  tone?: "danger" | "warning"
  onSelect: (id: PanelTabId) => void
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.active}
      class="ghr-tab"
      classList={{ active: props.active }}
      onClick={() => props.onSelect(props.id)}
    >
      <span>{props.label}</span>
      <Show when={props.count > 0 || props.id === "files"}>
        <span class="ghr-tab-count" classList={{ "ghr-tab-count-danger": props.tone === "danger", "ghr-tab-count-warning": props.tone === "warning" }}>
          {props.count}
        </span>
      </Show>
    </button>
  )
}

function PrEmptyState(props: { error: PrError; onRetry: () => void; directory: string }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const title = () => {
    switch (props.error.code) {
      case "no-pr":
        return "No pull request for this branch"
      case "gh-missing":
        return "GitHub CLI (gh) not found"
      case "unauthenticated":
        return "GitHub CLI is not signed in"
      case "not-git":
        return "Not a git repository"
      case "not-found":
        return "Pull request not found"
      case "timeout":
        return "GitHub CLI timed out"
      default:
        return "Couldn't load pull request"
    }
  }
  const icon = () => {
    switch (props.error.code) {
      case "no-pr":
        return "github" as const
      case "gh-missing":
        return "terminal" as const
      case "unauthenticated":
        return "github" as const
      case "not-git":
        return "branch" as const
      case "timeout":
        return "clock" as const
      default:
        return "circle-exclamation" as const
    }
  }
  return (
    <div class="ghr-state ghr-empty-state">
      <div class="ghr-empty-icon">
        <ui.Icon name={icon()} size="large" />
      </div>
      <div class="ghr-empty-title">{title()}</div>
      <Show when={props.error.message}>
        <div class="ghr-empty-message">{props.error.message}</div>
      </Show>
      <Show when={props.error.hint}>
        <div class="ghr-muted ghr-empty-hint">{props.error.hint}</div>
      </Show>
      <div class="ghr-empty-dir ghr-muted" title={props.directory}>
        Session directory: {props.directory}
      </div>
      <div class="ghr-empty-actions">
        <ui.Button size="small" variant="neutral" icon="refresh" onClick={props.onRetry}>
          Refresh
        </ui.Button>
      </div>
    </div>
  )
}
