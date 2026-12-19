import { describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

const fileReview = loadCjs<any>("gui/file-review.js")

describe("file review statuses", () => {
  it("offers approved, viewed and needs more attention", () => {
    expect(fileReview.FILE_REVIEW_STATUS_OPTIONS).toEqual([
      { value: "approved", label: "Approved" },
      { value: "viewed", label: "Viewed" },
      { value: "needs_more_attention", label: "Needs more attention" },
    ])
    expect(fileReview.normalizeFileReviewStatus("viewed")).toBe("viewed")
    expect(fileReview.normalizeFileReviewStatus("mark_viewed")).toBeNull()
  })

  it("keys statuses by PR head and updates and clears maps", () => {
    const scope = { serverId: "srv", directory: "/repo" }
    const pr = { number: 7, headSha: "sha-1" }
    const key = fileReview.fileReviewKey(scope, pr)
    expect(key).toBe("srv\n/repo\n7\nsha-1")

    let map = fileReview.updateFileReviewMap({}, key, "src/a.ts", "approved")
    expect(fileReview.fileReviewStatusFromMap(map, key, "src/a.ts")).toBe("approved")

    map = fileReview.updateFileReviewMap(map, key, "src/b.ts", "needs_more_attention")
    expect(map[key]).toEqual({ "src/a.ts": "approved", "src/b.ts": "needs_more_attention" })

    expect(fileReview.updateFileReviewMap(map, key, "src/a.ts", "bogus")).toBe(map)

    map = fileReview.updateFileReviewMap(map, key, "src/a.ts", null)
    expect(map[key]).toEqual({ "src/b.ts": "needs_more_attention" })

    map = fileReview.updateFileReviewMap(map, key, "src/b.ts", null)
    expect(map).toEqual({})
  })

  it("drops stale statuses for the same PR when the head changes", () => {
    const scope = { serverId: "srv", directory: "/repo" }
    const oldPr = { number: 7, headSha: "sha-1" }
    const newPr = { number: 7, headSha: "sha-2" }
    const otherPr = { number: 8, headSha: "sha-2" }

    let map = fileReview.updateFileReviewMap({}, fileReview.fileReviewKey(scope, oldPr), "a.ts", "viewed")
    map = fileReview.updateFileReviewMap(map, fileReview.fileReviewKey(scope, otherPr), "b.ts", "approved")
    map = fileReview.dropOtherFileReviewHeads(map, scope, newPr)
    expect(Object.keys(map)).toEqual([fileReview.fileReviewKey(scope, otherPr)])

    map = fileReview.updateFileReviewMap(map, fileReview.fileReviewKey(scope, newPr), "a.ts", "approved")
    expect(fileReview.fileReviewStatusFromMap(map, fileReview.fileReviewKey(scope, newPr), "a.ts")).toBe("approved")
  })
})

describe("commentCountsForFile", () => {
  const file = { path: "src/new.ts", previousPath: "src/old.ts" }
  const threads = [
    { path: "src/new.ts", isResolved: false, comments: [{}, {}] },
    { path: "src/old.ts", isResolved: true, comments: [{}] },
    { path: "src/other.ts", isResolved: false, comments: [{}] },
  ]
  const drafts = [{ path: "src/new.ts" }, { path: "src/new.ts" }, { path: "src/old.ts" }, { path: "src/other.ts" }]

  it("counts published inline comments separately from staged drafts", () => {
    expect(fileReview.commentCountsForFile(file, threads, drafts)).toEqual({
      published: 3,
      unresolved: 1,
      staged: 3,
    })
  })

  it("handles missing inputs", () => {
    expect(fileReview.commentCountsForFile(file, undefined, undefined)).toEqual({
      published: 0,
      unresolved: 0,
      staged: 0,
    })
  })
})

describe("fileReviewProgress", () => {
  const files = [{ path: "a.ts" }, { path: "b.ts" }, { path: "c.ts" }, { path: "d.ts" }]
  const statuses: Record<string, string | null> = {
    "a.ts": "approved",
    "b.ts": "viewed",
    "c.ts": "needs_more_attention",
    "d.ts": null,
  }

  it("counts approved and viewed files as reviewed", () => {
    expect(fileReview.fileReviewProgress(files, (path: string) => statuses[path])).toEqual({
      reviewed: 2,
      total: 4,
    })
  })

  it("handles missing inputs", () => {
    expect(fileReview.fileReviewProgress(undefined, () => "approved")).toEqual({ reviewed: 0, total: 0 })
    expect(fileReview.fileReviewProgress(files, null)).toEqual({ reviewed: 0, total: 4 })
  })
})
