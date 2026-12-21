import { describe, expect, it } from "vitest"
import type { PrSummary, ReviewThread } from "../src/rpc"
import { loadCjs } from "./load-cjs"

const { buildReviewPrompt, buildThreadPrompt } = loadCjs<{
  buildReviewPrompt: (pr: PrSummary, unresolvedThreads?: number) => string
  buildThreadPrompt: (pr: PrSummary, thread: ReviewThread) => string
}>("gui/prompts.js")

const pr: PrSummary = {
  number: 42,
  title: "Add widget caching",
  body: "Details",
  state: "open",
  isDraft: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  url: "https://github.com/acme/widget/pull/42",
  host: "github.com",
  owner: "acme",
  repo: "widget",
  author: { login: "alice", name: "Alice" },
  baseRefName: "main",
  headRefName: "feature/cache",
  additions: 100,
  deletions: 20,
  changedFiles: 5,
  headSha: "abc123",
  baseSha: "def456",
  mergeable: "MERGEABLE",
  reviewDecision: "REVIEW_REQUIRED",
  reviewers: [],
  checks: [
    { name: "test", state: "success", description: null, url: null, workflow: "CI" },
    { name: "lint", state: "failure", description: null, url: null, workflow: "CI" },
  ],
  labels: [],
  isCrossRepository: false,
  commits: [
    { oid: "abc123", headline: "Add cache", body: "", author: "alice", date: "2026-12-01T00:00:00Z", url: null },
  ],
}

const thread: ReviewThread = {
  id: "PRRT_1",
  isResolved: false,
  isOutdated: false,
  path: "src/cache.ts",
  line: 12,
  originalLine: 12,
  side: "RIGHT",
  startLine: null,
  comments: [
    {
      id: 1,
      author: { login: "bob", name: "Bob" },
      body: "Can this cache be bounded?",
      createdAt: "2026-12-02T00:00:00Z",
      updatedAt: "2026-12-02T00:00:00Z",
      url: "https://github.com/acme/widget/pull/42#discussion_r1",
      replyToId: null,
    },
    {
      id: 2,
      author: { login: "alice", name: "Alice" },
      body: "Good point, adding an LRU.",
      createdAt: "2026-12-02T01:00:00Z",
      updatedAt: "2026-12-02T01:00:00Z",
      url: "https://github.com/acme/widget/pull/42#discussion_r2",
      replyToId: 1,
    },
  ],
}

describe("composer prompts", () => {
  it("builds a PR review prompt with a compact summary and gh CLI steering", () => {
    const prompt = buildReviewPrompt(pr, 2)
    expect(prompt).toContain('Please review pull request #42: "Add widget caching".')
    expect(prompt).toContain("Repository: acme/widget (https://github.com/acme/widget/pull/42)")
    expect(prompt).toContain("Branch: feature/cache → main")
    expect(prompt).toContain("Size: 5 files, +100 −20, 1 commits")
    expect(prompt).toContain("Checks: 1 failing · 1 passing")
    expect(prompt).toContain("Review threads: 2 unresolved")
    expect(prompt).toContain("gh pr view 42 --repo acme/widget")
    expect(prompt).toContain("gh pr diff 42 --repo acme/widget")
  })

  it("omits the review threads line when the unresolved count is unknown", () => {
    const prompt = buildReviewPrompt(pr)
    expect(prompt).not.toContain("Review threads:")
    expect(prompt).toContain("Please review pull request #42")
  })

  it("builds a thread prompt with location and comments", () => {
    const prompt = buildThreadPrompt(pr, thread)
    expect(prompt).toContain("Address this review thread on pull request #42")
    expect(prompt).toContain("Thread location: src/cache.ts:12 (RIGHT side)")
    expect(prompt).toContain("@bob: Can this cache be bounded?")
    expect(prompt).toContain("@alice: Good point, adding an LRU.")
    expect(prompt).toContain("gh pr diff 42 --repo acme/widget")
  })
})
