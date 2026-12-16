import type { ServerRef } from "@opencode/plugin/gui"
import { createStore } from "solid-js/store"
import { GhReviewRpc, type PrError, type PrSummary, type SummaryResult } from "../rpc"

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
  return {
    ok: false,
    error: {
      code: "unknown",
      message: error instanceof Error ? error.message : String(error),
      hint: "Check that the OpenCode server is running and try again.",
    },
  }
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
