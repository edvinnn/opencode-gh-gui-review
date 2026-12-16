import { describe, expect, it } from "vitest"
import {
  ensureReview,
  ensureSummary,
  reviewFor,
  reviewUiFor,
  setActiveReviewTab,
  setSelectedReviewPath,
} from "../src/gui/state"

function fixture(id: string) {
  let summaryCalls = 0
  let filesCalls = 0
  let prHeadSha = "sha-1"
  const files = [
    { path: "src/a.ts", previousPath: null, status: "modified", additions: 1, deletions: 1, changes: 2, patch: null, sha: null, blobUrl: null },
    { path: "src/b.ts", previousPath: null, status: "modified", additions: 2, deletions: 0, changes: 2, patch: null, sha: null, blobUrl: null },
  ]
  const client = {
    rpc: () => ({
      summary: async () => {
        summaryCalls++
        return {
          ok: true as const,
          pr: {
            number: 7,
            headSha: prHeadSha,
            title: "Cached PR",
          },
        }
      },
      files: async () => {
        filesCalls++
        return { ok: true as const, files }
      },
      threads: async () => ({ ok: true as const, threads: [] }),
      conversation: async () => ({ ok: true as const, comments: [], reviews: [] }),
    }),
  }
  return {
    server: { id, client } as never,
    directory: "/repo",
    files,
    counts: () => ({ summaryCalls, filesCalls }),
    pushHead: () => {
      prHeadSha = "sha-2"
    },
  }
}

describe("ensureReview", () => {
  it("reuses cached data across panel mounts and preserves panel UI state", async () => {
    const f = fixture("cache-server")
    await ensureReview(f.server, f.directory, false)
    expect(f.counts()).toEqual({ summaryCalls: 1, filesCalls: 1 })
    expect(reviewFor("cache-server", f.directory)?.files).toHaveLength(2)
    expect(reviewUiFor("cache-server", f.directory)).toEqual({ activeTab: "files", selectedPath: "src/a.ts" })

    setActiveReviewTab("cache-server", f.directory, "conversation")
    setSelectedReviewPath("cache-server", f.directory, "src/b.ts")

    await ensureReview(f.server, f.directory, false)
    expect(f.counts()).toEqual({ summaryCalls: 1, filesCalls: 1 })
    expect(reviewFor("cache-server", f.directory)?.files).toHaveLength(2)
    expect(reviewUiFor("cache-server", f.directory)).toEqual({
      activeTab: "conversation",
      selectedPath: "src/b.ts",
    })
  })

  it("refreshes on demand and when the PR head changes", async () => {
    const f = fixture("refresh-server")
    await ensureReview(f.server, f.directory, false)
    await ensureReview(f.server, f.directory, true)
    expect(f.counts()).toEqual({ summaryCalls: 2, filesCalls: 2 })

    f.pushHead()
    setSelectedReviewPath("refresh-server", f.directory, "src/b.ts")
    await ensureSummary(f.server, f.directory, true)
    await ensureReview(f.server, f.directory, false)
    expect(f.counts()).toEqual({ summaryCalls: 3, filesCalls: 3 })
    expect(reviewUiFor("refresh-server", f.directory).selectedPath).toBe("src/a.ts")
  })
})
