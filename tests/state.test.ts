import { describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

interface Scope {
  serverId: string
  directory: string
}

const { createState } = loadCjs<{
  createState: (options: {
    rpc: (scope: Scope, method: string, input: unknown) => Promise<any>
    notify?: () => void
    onDraftsChanged?: () => void
  }) => any
}>("gui/state.js")

function fixture(id: string) {
  let summaryCalls = 0
  let filesCalls = 0
  let prHeadSha = "sha-1"
  let summaryError: any = null
  const files = [
    { path: "src/a.ts", previousPath: null, status: "modified", additions: 1, deletions: 1, changes: 2, patch: null, sha: null, blobUrl: null },
    { path: "src/b.ts", previousPath: null, status: "modified", additions: 2, deletions: 0, changes: 2, patch: null, sha: null, blobUrl: null },
  ]
  const rpc = async (_scope: Scope, method: string) => {
    switch (method) {
      case "summary":
        summaryCalls++
        if (summaryError) return { ok: false, error: summaryError }
        return {
          ok: true,
          pr: {
            number: 7,
            headSha: prHeadSha,
            title: "Cached PR",
          },
        }
      case "files":
        filesCalls++
        return { ok: true, files }
      case "threads":
        return { ok: true, threads: [] }
      case "conversation":
        return { ok: true, comments: [], reviews: [] }
      default:
        throw new Error(`unexpected method: ${method}`)
    }
  }
  return {
    scope: { serverId: id, directory: "/repo" },
    state: createState({ rpc }),
    files,
    counts: () => ({ summaryCalls, filesCalls }),
    pushHead: () => {
      prHeadSha = "sha-2"
    },
    failSummary: (error: any) => {
      summaryError = error
    },
  }
}

describe("ensureReview", () => {
  it("reuses cached data across panel mounts and preserves panel UI state", async () => {
    const f = fixture("cache-server")
    await f.state.ensureReview(f.scope, false)
    expect(f.counts()).toEqual({ summaryCalls: 1, filesCalls: 1 })
    expect(f.state.reviewFor(f.scope).files).toHaveLength(2)
    expect(f.state.reviewUiFor(f.scope)).toEqual({ activeTab: "files", selectedPath: "src/a.ts" })

    f.state.setActiveReviewTab(f.scope, "conversation")
    f.state.setSelectedReviewPath(f.scope, "src/b.ts")

    await f.state.ensureReview(f.scope, false)
    expect(f.counts()).toEqual({ summaryCalls: 1, filesCalls: 1 })
    expect(f.state.reviewFor(f.scope).files).toHaveLength(2)
    expect(f.state.reviewUiFor(f.scope)).toEqual({
      activeTab: "conversation",
      selectedPath: "src/b.ts",
    })
  })

  it("refreshes on demand and when the PR head changes", async () => {
    const f = fixture("refresh-server")
    await f.state.ensureReview(f.scope, false)
    await f.state.ensureReview(f.scope, true)
    expect(f.counts()).toEqual({ summaryCalls: 2, filesCalls: 2 })

    f.pushHead()
    f.state.setSelectedReviewPath(f.scope, "src/b.ts")
    await f.state.ensureSummary(f.scope, true)
    await f.state.ensureReview(f.scope, false)
    expect(f.counts()).toEqual({ summaryCalls: 3, filesCalls: 3 })
    expect(f.state.reviewUiFor(f.scope).selectedPath).toBe("src/a.ts")
  })

  it("clears a cached PR when the current branch has no pull request", async () => {
    const f = fixture("no-pr-server")
    await f.state.ensureSummary(f.scope, false)
    expect(f.state.summaryFor(f.scope).pr.number).toBe(7)

    f.failSummary({ code: "no-pr", message: "No pull request found for branch `main`.", hint: null })
    const entry = await f.state.ensureSummary(f.scope, true)
    expect(entry.pr).toBeNull()
    expect(entry.error.code).toBe("no-pr")
    expect(f.state.summaryFor(f.scope).pr).toBeNull()
  })

  it("keeps the last loaded PR on transient refresh errors", async () => {
    const f = fixture("transient-error-server")
    await f.state.ensureSummary(f.scope, false)

    f.failSummary({ code: "timeout", message: "The gh command timed out.", hint: null })
    const entry = await f.state.ensureSummary(f.scope, true)
    expect(entry.pr.number).toBe(7)
    expect(entry.error.code).toBe("timeout")
  })
})

describe("drafts", () => {
  it("evicts draft entries when their last draft is removed or cleared", () => {
    const f = fixture("drafts-server")
    const key = f.state.draftKey(f.scope, 7)
    const otherKey = f.state.draftKey({ serverId: "other-server", directory: "/repo" }, 7)
    const draft = (id: string) => ({
      id,
      path: "src/a.ts",
      line: 1,
      side: "RIGHT",
      body: "note",
      createdAt: 1,
    })

    f.state.addDraft(key, draft("one"))
    f.state.addDraft(key, draft("two"))
    f.state.addDraft(otherKey, draft("three"))
    expect(f.state.draftKeys()).toEqual(expect.arrayContaining([key, otherKey]))

    f.state.removeDraft(key, "one")
    expect(f.state.draftsFor(key).map((item: any) => item.id)).toEqual(["two"])
    expect(f.state.draftKeys()).toEqual(expect.arrayContaining([key, otherKey]))

    f.state.removeDraft(key, "two")
    expect(f.state.draftsFor(key)).toEqual([])
    expect(f.state.draftKeys()).toEqual([otherKey])

    f.state.clearDrafts(otherKey)
    expect(f.state.draftsFor(otherKey)).toEqual([])
    expect(f.state.draftKeys()).toEqual([])
  })

  it("notifies persistence hooks and snapshots/restores draft entries", () => {
    let changedCount = 0
    const state = createState({
      rpc: async () => {
        throw new Error("not used")
      },
      onDraftsChanged: () => {
        changedCount++
      },
    })
    const scope = { serverId: "srv", directory: "/repo" }
    const key = state.draftKey(scope, 7)
    const draft = { id: "one", path: "src/a.ts", line: 1, side: "RIGHT", body: "first", createdAt: 10 }

    state.addDraft(key, draft)
    expect(changedCount).toBe(1)

    state.updateDraft(key, "one", "edited")
    expect(changedCount).toBe(2)
    state.updateDraft(key, "one", "edited")
    expect(changedCount).toBe(2)

    const snapshot = state.draftEntriesSnapshot()
    expect(snapshot[key]).toEqual([{ ...draft, body: "edited" }])
    snapshot[key][0].body = "mutated outside"
    expect(state.draftsFor(key)[0].body).toBe("edited")

    state.updateDraft(key, "one", "local edit")
    const restored = state.restoreDrafts({
      [key]: [
        { ...draft, body: "stale duplicate" },
        { ...draft, id: "two", body: "restored" },
      ],
    })
    expect(restored).toBe(true)
    expect(changedCount).toBe(3)
    expect(state.draftsFor(key).map((item: any) => `${item.id}:${item.body}`)).toEqual([
      "one:local edit",
      "two:restored",
    ])
    expect(state.restoreDrafts({ [key]: [{ ...draft, id: "two", body: "again" }] })).toBe(false)

    state.removeDraft(key, "one")
    expect(changedCount).toBe(4)
    state.clearDrafts(key)
    expect(changedCount).toBe(5)
  })
})
