import { createMemo, createSignal, For, Show } from "solid-js"
import type { MountedSession } from "@opencode/plugin/gui"
import { createKeyed, usePanel, usePlugin } from "@opencode/plugin/gui"
import { Changes } from "@opencode/plugin/gui/review"
import type { PrError, PrFile, PrSummary, ReviewThread } from "../rpc"
import { parsePatch, type DiffRow } from "../shared/diff"
import type { definition } from "./definition"
import { DraftCard, InlineCommentEditor, ThreadCard } from "./thread-card"
import { fileStatusClass, fileStatusLetter, formatPrError } from "./format"
import { addDraft, draftsFor, removeDraft, updateDraft, type DraftComment } from "./state"

interface FilesTabProps {
  directory: string
  session: MountedSession
  pr: PrSummary
  files: PrFile[]
  threads: ReviewThread[]
  loading: boolean
  filesError: PrError | null
  threadsError: PrError | null
  selectedPath: string | null
  onSelectFile: (path: string | null) => void
  onReload: (force?: boolean) => Promise<void>
  onAskAgent: (prompt: string) => void
  draftKey: string
}

export function FilesTab(props: FilesTabProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const panel = usePanel()
  const changes = ctx.use(Changes)
  const [filter, setFilter] = createSignal("")
  const [showResolved, setShowResolved] = createSignal(false)
  const [mobileList, setMobileList] = createSignal(true)

  const current = createMemo(() => props.files.find((file) => file.path === props.selectedPath) ?? props.files[0])
  const filtered = createMemo(() => {
    const query = filter().trim().toLowerCase()
    if (!query) return props.files
    return props.files.filter((file) => file.path.toLowerCase().includes(query))
  })

  const unresolvedByPath = createMemo(() => {
    const map = new Map<string, number>()
    for (const file of props.files) {
      let count = 0
      for (const thread of props.threads) {
        if (thread.isResolved) continue
        if (thread.path === file.path || (file.previousPath && thread.path === file.previousPath)) count++
      }
      map.set(file.path, count)
    }
    return map
  })

  const fileThreads = createMemo(() => {
    const file = current()
    if (!file) return []
    return props.threads.filter(
      (thread) => thread.path === file.path || (file.previousPath && thread.path === file.previousPath),
    )
  })

  const resolvedCount = createMemo(() => props.threads.filter((thread) => thread.isResolved).length)

  const sidebarVisible = () => (panel.placement() === "mobile" ? mobileList() : panel.sidebar.opened())

  const selectFile = (path: string) => {
    props.onSelectFile(path)
    if (panel.placement() === "mobile") setMobileList(false)
  }

  const openInReview = () => {
    const file = current()
    if (!file) return
    const live = changes()
    if (live.status !== "active") return
    // `focus` only updates the review panel's state and opens the side region if it is closed.
    // Since our PR panel already has the side region open, also show the review panel itself.
    live.value.open(props.session)
    live.value.focus(props.session, file.path)
  }

  return (
    <div
      class="ghr-files"
      classList={{
        "ghr-mobile": panel.placement() === "mobile",
        "ghr-mobile-list": panel.placement() === "mobile" && mobileList(),
      }}
    >
      <Show when={sidebarVisible()}>
        <aside class="ghr-file-sidebar">
          <div class="ghr-file-filter">
            <ui.Icon name="magnifying-glass" size="small" />
            <input
              class="ghr-input"
              type="search"
              aria-label="Filter files"
              placeholder="Filter files…"
              value={filter()}
              onInput={(event) => setFilter(event.currentTarget.value)}
            />
          </div>
          <div class="ghr-file-list" role="listbox" aria-label="Pull request files">
            <Show
              when={filtered().length > 0}
              fallback={
                <div class="ghr-file-list-empty ghr-muted">
                  {props.files.length === 0
                    ? props.loading
                      ? "Loading files…"
                      : "No changed files"
                    : "No files match the filter"}
                </div>
              }
            >
              <For each={filtered()}>
                {(file) => {
                  const unresolved = () => unresolvedByPath().get(file.path) ?? 0
                  const selected = () => current()?.path === file.path
                  return (
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected()}
                      class="ghr-file-row"
                      classList={{ selected: selected() }}
                      title={file.path}
                      onClick={() => selectFile(file.path)}
                    >
                      <div class="ghr-file-row-top">
                        <span class={`ghr-file-status ghr-status-${fileStatusClass(file.status)}`}>
                          {fileStatusLetter(file.status)}
                        </span>
                        <span class="ghr-file-name">{basename(file.path)}</span>
                        <Show when={unresolved() > 0}>
                          <span class="ghr-thread-badge" title={`${unresolved()} unresolved threads`}>
                            <ui.Icon name="comment" size="small" />
                            {unresolved()}
                          </span>
                        </Show>
                      </div>
                      <Show when={dirname(file.path)}>
                        <div class="ghr-file-dir">{dirname(file.path)}</div>
                      </Show>
                      <div class="ghr-file-row-meta">
                        <Show when={file.previousPath}>
                          {(previous) => <span class="ghr-muted ghr-file-renamed">from {previous()}</span>}
                        </Show>
                        <span class="ghr-muted">
                          <span class="ghr-stat-add">+{file.additions}</span>{" "}
                          <span class="ghr-stat-del">−{file.deletions}</span>
                        </span>
                      </div>
                    </button>
                  )
                }}
              </For>
            </Show>
          </div>
        </aside>
      </Show>

      <section class="ghr-diff-pane">
        <Show
          when={current()}
          fallback={
            <div class="ghr-state ghr-state-inline">
              <Show
                when={props.filesError}
                fallback={
                  <>
                    <Show when={props.loading} fallback={<span class="ghr-muted">No changed files in this pull request.</span>}>
                      <ui.Loader size="large" />
                      <span class="ghr-muted">Loading files…</span>
                    </Show>
                  </>
                }
              >
                {(error) => <ErrorBlock error={error()} onRetry={() => void props.onReload(true)} />}
              </Show>
            </div>
          }
        >
          {(file) => (
            <>
              <div class="ghr-diff-toolbar">
                <Show
                  when={panel.placement() === "mobile"}
                  fallback={
                    <ui.Tooltip value={panel.sidebar.opened() ? "Hide file list" : "Show file list"}>
                      <ui.IconButton
                        icon={panel.sidebar.opened() ? "sidebar-active" : "sidebar"}
                        label="Toggle file list"
                        size="small"
                        variant="ghost"
                        onClick={() => panel.sidebar.toggle()}
                      />
                    </ui.Tooltip>
                  }
                >
                  <ui.IconButton
                    icon="arrow-left"
                    label="Back to files"
                    size="small"
                    variant="ghost"
                    onClick={() => setMobileList(true)}
                  />
                </Show>
                <span class={`ghr-file-status ghr-status-${fileStatusClass(file().status)}`}>
                  {fileStatusLetter(file().status)}
                </span>
                <span class="ghr-diff-path" title={file().path}>
                  {file().path}
                </span>
                <Show when={file().previousPath}>
                  {(previous) => <span class="ghr-muted ghr-diff-renamed">← {previous()}</span>}
                </Show>
                <span class="ghr-muted ghr-diff-stats">
                  <span class="ghr-stat-add">+{file().additions}</span>{" "}
                  <span class="ghr-stat-del">−{file().deletions}</span>
                </span>
                <div class="ghr-spacer" />
                <Show when={resolvedCount() > 0}>
                  <button
                    type="button"
                    class="ghr-toolbar-btn"
                    classList={{ active: showResolved() }}
                    title="Show or hide resolved threads"
                    onClick={() => setShowResolved((value) => !value)}
                  >
                    <ui.Icon name={showResolved() ? "outline-eye" : "outline-eye-slash"} size="small" />
                    Resolved ({resolvedCount()})
                  </button>
                </Show>
                <Show when={changes().status === "active"}>
                  <ui.Button
                    size="small"
                    variant="ghost"
                    icon="review"
                    disabled={file().status === "removed"}
                    onClick={openInReview}
                  >
                    Open in Review tab
                  </ui.Button>
                </Show>
              </div>

              <Show when={props.threadsError}>
                {(error) => (
                  <div class="ghr-banner ghr-banner-warning">
                    <span>Review threads could not be loaded: {formatPrError(error())}</span>
                    <button type="button" class="ghr-link-btn" onClick={() => void props.onReload(true)}>
                      Retry
                    </button>
                  </div>
                )}
              </Show>

              <div class="ghr-diff-scroll">
                <DiffContent
                  client={props.session.server.client}
                  directory={props.directory}
                  pr={props.pr}
                  file={file()}
                  threads={fileThreads()}
                  showResolved={showResolved()}
                  draftKey={props.draftKey}
                  onAskAgent={props.onAskAgent}
                  onChanged={() => props.onReload(true)}
                />
              </div>
            </>
          )}
        </Show>
      </section>
    </div>
  )
}

function DiffContent(props: {
  client: MountedSession["server"]["client"]
  directory: string
  pr: PrSummary
  file: PrFile
  threads: ReviewThread[]
  showResolved: boolean
  draftKey: string
  onAskAgent: (prompt: string) => void
  onChanged: () => Promise<void> | void
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [editor, setEditor] = createSignal<{ path: string; line: number; side: "LEFT" | "RIGHT" } | null>(null)

  createKeyed(
    () => props.file.path,
    () => setEditor(null),
  )

  const hunks = createMemo(() => parsePatch(props.file.patch))

  const anchors = createMemo(() => {
    const set = new Set<string>()
    for (const hunk of hunks()) {
      for (const row of hunk.rows) {
        if (row.newLine != null) set.add(`RIGHT:${row.newLine}`)
        if (row.oldLine != null) set.add(`LEFT:${row.oldLine}`)
      }
    }
    return set
  })

  const threadIndex = createMemo(() => {
    const inline = new Map<string, ReviewThread[]>()
    const outdated: ReviewThread[] = []
    const valid = anchors()
    for (const thread of props.threads) {
      const side = thread.side ?? (thread.line != null ? "RIGHT" : null)
      const line = thread.line
      const key = side && line != null ? `${side}:${line}` : null
      if (key && valid.has(key)) {
        const list = inline.get(key) ?? []
        list.push(thread)
        inline.set(key, list)
      } else {
        outdated.push(thread)
      }
    }
    return { inline, outdated }
  })

  const fileDrafts = createMemo(() => draftsFor(props.draftKey).filter((draft) => draft.path === props.file.path))

  const draftIndex = createMemo(() => {
    const map = new Map<string, DraftComment[]>()
    for (const draft of fileDrafts()) {
      const key = `${draft.side}:${draft.line}`
      const list = map.get(key) ?? []
      list.push(draft)
      map.set(key, list)
    }
    return map
  })

  const visible = (thread: ReviewThread) => props.showResolved || !thread.isResolved

  const threadsAt = (key: string | null) => (key ? (threadIndex().inline.get(key) ?? []).filter(visible) : [])
  const draftsAt = (key: string | null) => (key ? (draftIndex().get(key) ?? []) : [])

  const anchorForRow = (row: DiffRow) => {
    if (row.kind === "del" && row.oldLine != null) return { side: "LEFT" as const, line: row.oldLine }
    if (row.newLine != null) return { side: "RIGHT" as const, line: row.newLine }
    if (row.oldLine != null) return { side: "LEFT" as const, line: row.oldLine }
    return null
  }

  const addComment = (row: DiffRow) => {
    const anchor = anchorForRow(row)
    if (!anchor) return
    setEditor({ path: props.file.path, ...anchor })
  }

  const submitDraft = (anchor: { path: string; line: number; side: "LEFT" | "RIGHT" }, body: string) => {
    addDraft(props.draftKey, {
      id: crypto.randomUUID(),
      path: anchor.path,
      line: anchor.line,
      side: anchor.side,
      body,
      createdAt: Date.now(),
    })
    setEditor(null)
  }

  const outdatedVisible = createMemo(() => threadIndex().outdated.filter(visible))

  return (
    <div class="ghr-diff-content">
      <Show
        when={hunks().length > 0}
        fallback={
          <div class="ghr-no-patch">
            <ui.Icon name="file-document" size="normal" />
            <div>
              <div class="ghr-no-patch-title">No text diff available</div>
              <div class="ghr-muted">
                This file may be binary, too large for the GitHub patch API, or renamed without content changes.
              </div>
            </div>
          </div>
        }
      >
        <For each={hunks()}>
          {(hunk) => (
            <div class="ghr-hunk">
              <div class="ghr-hunk-header">
                <span>{hunk.header}</span>
                <Show when={hunk.section}>
                  <span class="ghr-hunk-section">{hunk.section}</span>
                </Show>
              </div>
              <For each={hunk.rows}>
                {(row) => {
                  const rightKey = () => (row.newLine != null ? `RIGHT:${row.newLine}` : null)
                  const leftKey = () => (row.oldLine != null ? `LEFT:${row.oldLine}` : null)
                  const editorHere = () => {
                    const value = editor()
                    return (
                      value !== null &&
                      value.path === props.file.path &&
                      ((value.side === "RIGHT" && value.line === row.newLine) ||
                        (value.side === "LEFT" && value.line === row.oldLine && row.kind === "del"))
                    )
                  }
                  return (
                    <>
                      <div class={`ghr-diff-row ghr-diff-${row.kind}`}>
                        <div class="ghr-ln">{row.oldLine ?? ""}</div>
                        <div class="ghr-ln">{row.newLine ?? ""}</div>
                        <div class="ghr-sign">
                          <span class="ghr-sign-mark">
                            {row.kind === "add" ? "+" : row.kind === "del" ? "−" : " "}
                          </span>
                          <button
                            type="button"
                            class="ghr-add-comment"
                            title="Add a review comment on this line"
                            aria-label="Add a review comment on this line"
                            onClick={() => addComment(row)}
                          >
                            <ui.Icon name="plus-small" size="small" />
                          </button>
                        </div>
                        <div class="ghr-code">{row.content || " "}</div>
                      </div>

                      <For each={threadsAt(leftKey())}>
                        {(thread) => (
                          <ThreadCard
                            client={props.client}
                            directory={props.directory}
                            pr={props.pr}
                            thread={thread}
                            onChanged={props.onChanged}
                            onAskAgent={props.onAskAgent}
                          />
                        )}
                      </For>
                      <For each={threadsAt(rightKey())}>
                        {(thread) => (
                          <ThreadCard
                            client={props.client}
                            directory={props.directory}
                            pr={props.pr}
                            thread={thread}
                            onChanged={props.onChanged}
                            onAskAgent={props.onAskAgent}
                          />
                        )}
                      </For>
                      <For each={draftsAt(leftKey())}>
                        {(draft) => (
                          <DraftCard
                            draft={draft}
                            onEdit={(body) => updateDraft(props.draftKey, draft.id, body)}
                            onRemove={() => removeDraft(props.draftKey, draft.id)}
                          />
                        )}
                      </For>
                      <For each={draftsAt(rightKey())}>
                        {(draft) => (
                          <DraftCard
                            draft={draft}
                            onEdit={(body) => updateDraft(props.draftKey, draft.id, body)}
                            onRemove={() => removeDraft(props.draftKey, draft.id)}
                          />
                        )}
                      </For>
                      <Show when={editorHere()}>
                        <InlineCommentEditor
                          location={`${props.file.path}:${(row.newLine ?? row.oldLine) ?? "?"}`}
                          onSubmit={(body) => {
                            const value = editor()
                            if (value) submitDraft(value, body)
                          }}
                          onCancel={() => setEditor(null)}
                        />
                      </Show>
                    </>
                  )
                }}
              </For>
            </div>
          )}
        </For>
      </Show>

      <Show when={outdatedVisible().length > 0}>
        <div class="ghr-outdated">
          <div class="ghr-outdated-title">
            <ui.Icon name="clock" size="small" />
            Outdated threads ({outdatedVisible().length})
          </div>
          <For each={outdatedVisible()}>
            {(thread) => (
              <ThreadCard
                client={props.client}
                directory={props.directory}
                pr={props.pr}
                thread={thread}
                onChanged={props.onChanged}
                onAskAgent={props.onAskAgent}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

export function ErrorBlock(props: { error: PrError; onRetry: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  return (
    <div class="ghr-error-card">
      <div class="ghr-error-title">
        <ui.Icon name="circle-exclamation" size="normal" />
        {props.error.message}
      </div>
      <Show when={props.error.hint}>
        <div class="ghr-muted ghr-error-hint">{props.error.hint}</div>
      </Show>
      <div>
        <ui.Button size="small" variant="neutral" icon="refresh" onClick={props.onRetry}>
          Retry
        </ui.Button>
      </div>
    </div>
  )
}

function basename(path: string): string {
  const index = path.lastIndexOf("/")
  return index === -1 ? path : path.slice(index + 1)
}

function dirname(path: string): string {
  const index = path.lastIndexOf("/")
  return index === -1 ? "" : path.slice(0, index)
}
