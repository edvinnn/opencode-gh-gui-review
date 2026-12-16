import type { ServerRef } from "@opencode/plugin/gui"
import { createStore } from "solid-js/store"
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
  type SummaryResult,
  type ThreadsResult,
} from "../rpc"

export interface SummaryEntry {
  loading: boolean
  pr: PrSummary | null
  error: PrError | null
  fetchedAt: number
}

const [summaries, setSummaries] = createStore<Record<string, SummaryEntry | undefined>>({})
const inflight = new Map<string, Promise<SummaryEntry>>()

export function summaryScope(serverId: string, directory: string): string {
  return `${serverId}\n${directory}`
}

export function summaryFor(serverId: string, directory: string): SummaryEntry | undefined {
  return summaries[summaryScope(serverId, directory)]
}

function rpcFailure(error: unknown): SummaryResult {
  return { ok: false, error: clientFailure(error) }
}

function clientFailure(error: unknown): PrError {
  return {
    code: "unknown",
    message: error instanceof Error ? error.message : String(error),
    hint: "Check that the OpenCode server is running and try again.",
  }
}

export interface ReviewEntry {
  prKey: string
  files: PrFile[]
  threads: ReviewThread[]
  comments: IssueComment[]
  reviews: PrReview[]
  filesError: PrError | null
  threadsError: PrError | null
  conversationError: PrError | null
  loaded: boolean
  loading: boolean
  fetchedAt: number
}

export type ReviewTab = "files" | "conversation" | "checks" | "commits"

export interface ReviewUiState {
  activeTab: ReviewTab
  selectedPath: string | null
}

const [reviews, setReviews] = createStore<Record<string, ReviewEntry | undefined>>({})
const reviewInflight = new Map<string, Promise<void>>()
const [reviewUi, setReviewUi] = createStore<Record<string, ReviewUiState | undefined>>({})
const EMPTY_UI: ReviewUiState = { activeTab: "files", selectedPath: null }
const REVIEW_TTL = 60_000

export function reviewScope(serverId: string, directory: string): string {
  return `${serverId}\n${directory}`
}

export function reviewFor(serverId: string, directory: string): ReviewEntry | undefined {
  return reviews[reviewScope(serverId, directory)]
}

export function reviewUiFor(serverId: string, directory: string): ReviewUiState {
  return reviewUi[reviewScope(serverId, directory)] ?? EMPTY_UI
}

export function setActiveReviewTab(serverId: string, directory: string, tab: ReviewTab): void {
  const scope = reviewScope(serverId, directory)
  const current = reviewUi[scope]
  if (current?.activeTab === tab) return
  setReviewUi(scope, { activeTab: tab, selectedPath: current?.selectedPath ?? null })
}

export function setSelectedReviewPath(serverId: string, directory: string, path: string | null): void {
  const scope = reviewScope(serverId, directory)
  const current = reviewUi[scope]
  if ((current?.selectedPath ?? null) === path) return
  setReviewUi(scope, { activeTab: current?.activeTab ?? "files", selectedPath: path })
}

function reviewPrKey(directory: string, pr: PrSummary): string {
  return `${directory}\n${pr.number}\n${pr.headSha}`
}

function emptyReviewEntry(prKey: string, loading: boolean): ReviewEntry {
  return {
    prKey,
    files: [],
    threads: [],
    comments: [],
    reviews: [],
    filesError: null,
    threadsError: null,
    conversationError: null,
    loaded: !loading,
    loading,
    fetchedAt: loading ? 0 : Date.now(),
  }
}

/**
 * Loads (or reuses) the detailed PR review data for a session directory. Cached data is served
 * immediately across panel mounts; stale data is refreshed while preserving what is shown.
 */
export function ensureReview(
  server: Pick<ServerRef, "id" | "client">,
  directory: string,
  force = false,
): Promise<void> {
  const scope = reviewScope(server.id, directory)
  const existing = reviews[scope]
  const summaryPr = summaryFor(server.id, directory)?.pr ?? null
  if (
    !force &&
    existing &&
    existing.loaded &&
    !existing.loading &&
    !existing.filesError &&
    !existing.threadsError &&
    !existing.conversationError &&
    summaryPr &&
    existing.prKey === reviewPrKey(directory, summaryPr) &&
    Date.now() - existing.fetchedAt < REVIEW_TTL
  ) {
    return Promise.resolve()
  }
  const active = reviewInflight.get(scope)
  if (active) return active

  const previous = existing
  setReviews(scope, {
    prKey: previous?.prKey ?? "",
    files: previous?.files ?? [],
    threads: previous?.threads ?? [],
    comments: previous?.comments ?? [],
    reviews: previous?.reviews ?? [],
    filesError: previous?.filesError ?? null,
    threadsError: previous?.threadsError ?? null,
    conversationError: previous?.conversationError ?? null,
    loaded: previous?.loaded ?? false,
    loading: true,
    fetchedAt: previous?.fetchedAt ?? 0,
  })

  const task = (async () => {
    const summaryEntry = await ensureSummary(server, directory, force)
    const pr = summaryEntry.pr
    if (!pr) {
      setReviews(scope, {
        prKey: "",
        files: [],
        threads: [],
        comments: [],
        reviews: [],
        filesError: null,
        threadsError: null,
        conversationError: null,
        loaded: true,
        loading: false,
        fetchedAt: Date.now(),
      })
      setSelectedReviewPath(server.id, directory, null)
      return
    }

    const nextKey = reviewPrKey(directory, pr)
    if (reviews[scope]?.prKey !== nextKey) {
      setReviews(scope, {
        ...emptyReviewEntry(nextKey, true),
      })
      setSelectedReviewPath(server.id, directory, null)
    }

    const rpc = server.client.rpc(GhReviewRpc)
    const [filesResult, threadsResult, conversationResult] = await Promise.all([
      rpc
        .files({ directory, number: pr.number })
        .catch((error): FilesResult => ({ ok: false, error: clientFailure(error) })),
      rpc
        .threads({ directory, number: pr.number })
        .catch((error): ThreadsResult => ({ ok: false, error: clientFailure(error) })),
      rpc
        .conversation({ directory, number: pr.number })
        .catch((error): ConversationResult => ({ ok: false, error: clientFailure(error) })),
    ])

    const current = reviews[scope]
    setReviews(scope, {
      prKey: nextKey,
      files: filesResult.ok ? filesResult.files : (current?.files ?? []),
      threads: threadsResult.ok ? threadsResult.threads : (current?.threads ?? []),
      comments: conversationResult.ok ? conversationResult.comments : (current?.comments ?? []),
      reviews: conversationResult.ok ? conversationResult.reviews : (current?.reviews ?? []),
      filesError: filesResult.ok ? null : filesResult.error,
      threadsError: threadsResult.ok ? null : threadsResult.error,
      conversationError: conversationResult.ok ? null : conversationResult.error,
      loaded: true,
      loading: false,
      fetchedAt: Date.now(),
    })

    if (filesResult.ok) {
      const selected = reviewUi[scope]?.selectedPath ?? null
      if (!selected || !filesResult.files.some((file) => file.path === selected)) {
        setSelectedReviewPath(server.id, directory, filesResult.files[0]?.path ?? null)
      }
    }
  })().finally(() => {
    reviewInflight.delete(scope)
  })

  reviewInflight.set(scope, task)
  return task
}

/**
 * Loads (or reuses) the pull request summary for a session directory. Updates the shared
 * reactive store so the panel and the composer pill stay in sync.
 */
export function ensureSummary(
  server: Pick<ServerRef, "id" | "client">,
  directory: string,
  force = false,
): Promise<SummaryEntry> {
  const scope = summaryScope(server.id, directory)
  const existing = summaries[scope]
  if (!force && existing && !existing.loading) {
    if (existing.pr && Date.now() - existing.fetchedAt < 60_000) return Promise.resolve(existing)
    if (existing.error && Date.now() - existing.fetchedAt < 10_000) return Promise.resolve(existing)
  }
  const active = inflight.get(scope)
  if (active) return active

  const previous = existing?.pr ?? null
  setSummaries(scope, {
    loading: true,
    pr: previous,
    error: null,
    fetchedAt: existing?.fetchedAt ?? 0,
  })

  const task = (async (): Promise<SummaryEntry> => {
    let result: SummaryResult
    try {
      result = await server.client.rpc(GhReviewRpc).summary({ directory })
    } catch (error) {
      result = rpcFailure(error)
    }
    const entry: SummaryEntry = result.ok
      ? { loading: false, pr: result.pr, error: null, fetchedAt: Date.now() }
      : { loading: false, pr: previous, error: result.error, fetchedAt: Date.now() }
    setSummaries(scope, entry)
    return entry
  })().finally(() => {
    inflight.delete(scope)
  })

  inflight.set(scope, task)
  return task
}

/** Starts a background summary load without throwing. */
export function scheduleSummary(server: Pick<ServerRef, "id" | "client">, directory: string): void {
  if (!directory) return
  void ensureSummary(server, directory, false).catch(() => {})
}

export interface DraftComment {
  id: string
  path: string
  line: number
  side: "LEFT" | "RIGHT"
  body: string
  createdAt: number
}

const [drafts, setDrafts] = createStore<Record<string, DraftComment[]>>({})

export function draftKey(serverId: string, directory: string, number: number): string {
  return `${serverId}\n${directory}\n${number}`
}

export function draftsFor(key: string): DraftComment[] {
  return drafts[key] ?? []
}

export function addDraft(key: string, draft: DraftComment): void {
  setDrafts(key, (current) => [...(current ?? []), draft])
}

export function updateDraft(key: string, id: string, body: string): void {
  setDrafts(key, (current) => (current ?? []).map((draft) => (draft.id === id ? { ...draft, body } : draft)))
}

export function removeDraft(key: string, id: string): void {
  setDrafts(key, (current) => (current ?? []).filter((draft) => draft.id !== id))
}

export function clearDrafts(key: string): void {
  setDrafts(key, [])
}
