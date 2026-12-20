import { describe, expect, it } from "vitest"
import { createGitHubService, parseRepoUrl } from "../src/server/github"
import type { GhResult, GhRunOptions, GhRunner } from "../src/server/gh"

class FakeRunner implements GhRunner {
  readonly calls: { args: string[]; options: GhRunOptions }[] = []

  constructor(private handler: (args: string[], options: GhRunOptions) => GhResult) {}

  async run(args: string[], options: GhRunOptions): Promise<GhResult> {
    this.calls.push({ args, options })
    return this.handler(args, options)
  }
}

const ok = (stdout: unknown): GhResult => ({
  stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout),
  stderr: "",
  exitCode: 0,
})

const fail = (stderr: string, exitCode = 1): GhResult => ({
  stdout: "",
  stderr,
  exitCode,
})

function vars(args: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if ((arg === "-f" || arg === "-F") && args[index + 1]) {
      const pair = args[index + 1]
      const eq = pair.indexOf("=")
      if (eq !== -1) out[pair.slice(0, eq)] = pair.slice(eq + 1)
    }
  }
  return out
}

function query(args: string[]): string {
  return vars(args).query ?? ""
}

const summaryFixture = {
  number: 42,
  title: "Add widget caching",
  body: "Adds an LRU cache.",
  state: "OPEN",
  isDraft: false,
  author: { login: "alice", name: "Alice" },
  baseRefName: "main",
  headRefName: "feature/cache",
  additions: 120,
  deletions: 8,
  changedFiles: 3,
  url: "https://github.com/acme/widget/pull/42",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  reviewDecision: "REVIEW_REQUIRED",
  reviewRequests: [
    { __typename: "User", login: "bob" },
    { __typename: "Team", name: "Core" },
  ],
  latestReviews: [
    { author: { login: "carol" }, state: "APPROVED", submittedAt: "2026-12-02T00:00:00Z" },
    { author: { login: "bob" }, state: "COMMENTED", submittedAt: "2026-12-02T01:00:00Z" },
  ],
  statusCheckRollup: [
    { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/checks/1", workflowName: "CI" },
    { __typename: "CheckRun", name: "lint", status: "IN_PROGRESS", conclusion: null, detailsUrl: null, workflowName: "CI" },
    { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/checks/3", workflowName: "CI" },
    { __typename: "StatusContext", context: "deploy/preview", state: "SUCCESS", targetUrl: "https://preview.example", description: "ready" },
  ],
  headRefOid: "abc1234567890",
  baseRefOid: "def4567890123",
  mergeable: "MERGEABLE",
  labels: [{ name: "enhancement", color: "84b6eb" }, { name: "review" }],
  isCrossRepository: false,
  commits: [
    {
      oid: "abc1234567890",
      messageHeadline: "Add LRU cache",
      messageBody: "Details here",
      committedDate: "2026-12-01T12:00:00Z",
      authors: [{ login: "alice", name: "Alice" }],
    },
  ],
}

describe("parseRepoUrl", () => {
  it("parses github.com and GitHub Enterprise pull request URLs", () => {
    expect(parseRepoUrl("https://github.com/acme/widget/pull/42")).toEqual({
      host: "github.com",
      owner: "acme",
      name: "widget",
    })
    expect(parseRepoUrl("https://ghe.example.com/acme/widget/pull/7")).toEqual({
      host: "ghe.example.com",
      owner: "acme",
      name: "widget",
    })
    expect(parseRepoUrl("not a url")).toBeNull()
  })
})

describe("GitHubService.summary", () => {
  it("normalizes gh pr view output", async () => {
    const runner = new FakeRunner((args) => {
      expect(args.slice(0, 4)).toEqual(["pr", "view", "--json", args[3]])
      return ok(summaryFixture)
    })
    const service = createGitHubService(runner)
    const result = await service.summary("/repo", new AbortController().signal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.pr).toMatchObject({
      number: 42,
      title: "Add widget caching",
      state: "open",
      owner: "acme",
      repo: "widget",
      host: "github.com",
      headRefName: "feature/cache",
      baseRefName: "main",
      additions: 120,
      deletions: 8,
      changedFiles: 3,
      headSha: "abc1234567890",
      baseSha: "def4567890123",
      mergeable: "MERGEABLE",
      reviewDecision: "REVIEW_REQUIRED",
      labels: ["enhancement", "review"],
      isCrossRepository: false,
    })
    expect(result.pr.author).toEqual({ login: "alice", name: "Alice" })
    expect(result.pr.reviewers).toEqual([
      { name: "carol", kind: "user", state: "approved" },
      { name: "bob", kind: "user", state: "requested" },
      { name: "Core", kind: "team", state: "requested" },
    ])
    expect(result.pr.checks).toEqual([
      { name: "test", state: "success", description: null, url: "https://github.com/checks/1", workflow: "CI" },
      { name: "lint", state: "pending", description: null, url: null, workflow: "CI" },
      { name: "e2e", state: "failure", description: null, url: "https://github.com/checks/3", workflow: "CI" },
      { name: "deploy/preview", state: "success", description: "ready", url: "https://preview.example", workflow: null },
    ])
    expect(result.pr.commits).toEqual([
      {
        oid: "abc1234567890",
        headline: "Add LRU cache",
        body: "Details here",
        author: "alice",
        date: "2026-12-01T12:00:00Z",
        url: "https://github.com/acme/widget/pull/42/commits/abc1234567890",
      },
    ])
    expect(runner.calls[0].options.cwd).toBe("/repo")
  })

  it("maps missing gh, auth, git and no-PR failures to typed errors", async () => {
    const cases: Array<[GhResult, string]> = [
      [{ stdout: "", stderr: "", exitCode: null, spawnError: "ENOENT" }, "gh-missing"],
      [fail("To get started with GitHub CLI, please run:  gh auth login"), "unauthenticated"],
      [fail("fatal: not a git repository (or any of the parent directories): .git"), "not-git"],
      [fail('no pull requests found for branch "feature/none"\n'), "no-pr"],
      [fail("HTTP 404: Not Found (https://api.github.com/graphql)"), "not-found"],
      [fail("API rate limit exceeded for user"), "api"],
    ]
    for (const [result, code] of cases) {
      const service = createGitHubService(new FakeRunner(() => result))
      const summary = await service.summary("/repo")
      expect(summary.ok).toBe(false)
      if (summary.ok) continue
      expect(summary.error.code).toBe(code)
      expect(summary.error.message.length).toBeGreaterThan(0)
    }
  })

  it("maps missing, non-directory, and unreadable session directories to invalid-directory", async () => {
    const cases: Array<[GhResult, string]> = [
      [
        { stdout: "", stderr: "", exitCode: null, spawnError: "ENOENT", cwd: "/missing", cwdError: "missing" },
        "does not exist",
      ],
      [
        { stdout: "", stderr: "", exitCode: null, spawnError: "ENOTDIR", cwd: "/file", cwdError: "not-directory" },
        "not a directory",
      ],
      [
        { stdout: "", stderr: "", exitCode: null, spawnError: "EACCES", cwd: "/locked", cwdError: "unreadable" },
        "not readable",
      ],
      [
        {
          stdout: "",
          stderr: "",
          exitCode: null,
          spawnError: "ENOENT",
          spawnErrorSyscall: "chdir",
          spawnErrorPath: "/missing",
        },
        "does not exist",
      ],
      [
        {
          stdout: "",
          stderr: "",
          exitCode: null,
          spawnError: "ENOENT",
          cwd: "/repo",
          spawnErrorPath: "/repo",
        },
        "does not exist",
      ],
    ]
    for (const [result, expectedMessage] of cases) {
      const service = createGitHubService(new FakeRunner(() => result))
      const summary = await service.summary("/repo")
      expect(summary.ok).toBe(false)
      if (summary.ok) continue
      expect(summary.error.code).toBe("invalid-directory")
      expect(summary.error.message).toContain(expectedMessage)
      expect(summary.error.hint).toContain("directory")
      expect(summary.error.hint).not.toContain("cli.github.com")
    }
  })

  it("keeps missing gh distinct from invalid directories", async () => {
    const service = createGitHubService(
      new FakeRunner(() => ({ stdout: "", stderr: "", exitCode: null, spawnError: "ENOENT" })),
    )
    const result = await service.summary("/repo")
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe("gh-missing")
    expect(result.error.hint).toContain("cli.github.com")
  })

  it("does not classify an unrelated ENOTDIR spawn error as a directory failure", async () => {
    const service = createGitHubService(
      new FakeRunner(() => ({ stdout: "", stderr: "", exitCode: null, spawnError: "ENOTDIR" })),
    )
    const result = await service.summary("/repo")
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe("unknown")
    expect(result.error.message).toContain("ENOTDIR")
  })

  it("keeps the branch name in the no-PR message", async () => {
    const service = createGitHubService(
      new FakeRunner(() => fail('no pull requests found for branch "feature/none"\n')),
    )
    const result = await service.summary("/repo")
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).toContain("feature/none")
    expect(result.error.hint).toBeTruthy()
  })

  it("succeeds even when gh prints a hint to stderr", async () => {
    const service = createGitHubService(
      new FakeRunner(() => ({ stdout: JSON.stringify(summaryFixture), stderr: "hint: something\n", exitCode: 0 })),
    )
    const result = await service.summary("/repo")
    expect(result.ok).toBe(true)
  })
})

describe("GitHubService read methods", () => {
  const repoView = ok({ nameWithOwner: "acme/widget", url: "https://github.com/acme/widget" })

  it("lists files across paginated responses", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("--paginate") && args.some((arg) => arg.includes("/pulls/42/files"))) {
        expect(args).toContain("--slurp")
        return ok([
          [
            {
              filename: "src/a.ts",
              status: "modified",
              additions: 3,
              deletions: 1,
              changes: 4,
              patch: "@@ -1 +1 @@\n-a\n+b",
              sha: "aaa",
              blob_url: "https://github.com/acme/widget/blob/abc/src/a.ts",
            },
          ],
          [
            {
              filename: "src/b.ts",
              previous_filename: "src/old-b.ts",
              status: "renamed",
              additions: 0,
              deletions: 0,
              changes: 0,
            },
          ],
        ])
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.files("/repo", 42)
    expect(result).toEqual({
      ok: true,
      files: [
        {
          path: "src/a.ts",
          previousPath: null,
          status: "modified",
          additions: 3,
          deletions: 1,
          changes: 4,
          patch: "@@ -1 +1 @@\n-a\n+b",
          sha: "aaa",
          blobUrl: "https://github.com/acme/widget/blob/abc/src/a.ts",
        },
        {
          path: "src/b.ts",
          previousPath: "src/old-b.ts",
          status: "renamed",
          additions: 0,
          deletions: 0,
          changes: 0,
          patch: null,
          sha: null,
          blobUrl: null,
        },
      ],
    })
    expect(runner.calls.some((call) => call.args.includes("--hostname") && call.args.includes("github.com"))).toBe(true)
  })

  it("loads review threads with pagination and nested comment pagination", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      const q = query(args)
      const v = vars(args)
      if (q.includes("node(id: $threadId)")) {
        expect(v.threadId).toBe("PRRT_1")
        expect(v.cursor).toBe("CM1")
        return ok({
          data: {
            node: {
              comments: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    databaseId: 102,
                    author: { login: "alice" },
                    body: "Done",
                    createdAt: "2026-12-02T02:00:00Z",
                    updatedAt: "2026-12-02T02:00:00Z",
                    url: "https://github.com/acme/widget/pull/42#discussion_r102",
                    replyTo: { databaseId: 101 },
                  },
                ],
              },
            },
          },
        })
      }
      if (q.includes("reviewThreads")) {
        if (!v.cursor) {
          return ok({
            data: {
              repository: {
                pullRequest: {
                  reviewThreads: {
                    pageInfo: { hasNextPage: true, endCursor: "CUR1" },
                    nodes: [
                      {
                        id: "PRRT_1",
                        isResolved: false,
                        isOutdated: false,
                        path: "src/a.ts",
                        line: 10,
                        originalLine: 10,
                        diffSide: "RIGHT",
                        startLine: null,
                        comments: {
                          pageInfo: { hasNextPage: true, endCursor: "CM1" },
                          nodes: [
                            {
                              databaseId: 101,
                              author: { login: "bob" },
                              body: "Question",
                              createdAt: "2026-12-02T01:00:00Z",
                              updatedAt: "2026-12-02T01:00:00Z",
                              url: "https://github.com/acme/widget/pull/42#discussion_r101",
                              replyTo: null,
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          })
        }
        expect(v.cursor).toBe("CUR1")
        return ok({
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: "PRRT_2",
                      isResolved: true,
                      isOutdated: true,
                      path: "src/b.ts",
                      line: null,
                      originalLine: 5,
                      diffSide: "LEFT",
                      startLine: null,
                      comments: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        nodes: [],
                      },
                    },
                  ],
                },
              },
            },
          },
        })
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.threads("/repo", 42)
    expect(result).toEqual({
      ok: true,
      threads: [
        {
          id: "PRRT_1",
          isResolved: false,
          isOutdated: false,
          path: "src/a.ts",
          line: 10,
          originalLine: 10,
          side: "RIGHT",
          startLine: null,
          comments: [
            {
              id: 101,
              author: { login: "bob", name: null },
              body: "Question",
              createdAt: "2026-12-02T01:00:00Z",
              updatedAt: "2026-12-02T01:00:00Z",
              url: "https://github.com/acme/widget/pull/42#discussion_r101",
              replyToId: null,
            },
            {
              id: 102,
              author: { login: "alice", name: null },
              body: "Done",
              createdAt: "2026-12-02T02:00:00Z",
              updatedAt: "2026-12-02T02:00:00Z",
              url: "https://github.com/acme/widget/pull/42#discussion_r102",
              replyToId: 101,
            },
          ],
        },
        {
          id: "PRRT_2",
          isResolved: true,
          isOutdated: true,
          path: "src/b.ts",
          line: null,
          originalLine: 5,
          side: "LEFT",
          startLine: null,
          comments: [],
        },
      ],
    })
  })

  it("loads conversation comments and submitted reviews", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.some((arg) => arg.includes("/issues/42/comments"))) {
        return ok([
          [
            {
              id: 1,
              user: { login: "alice" },
              body: "Thanks!",
              created_at: "2026-12-02T00:00:00Z",
              updated_at: "2026-12-02T00:00:00Z",
              html_url: "https://github.com/acme/widget/pull/42#issuecomment-1",
              author_association: "MEMBER",
            },
          ],
        ])
      }
      if (args.some((arg) => arg.includes("/pulls/42/reviews"))) {
        return ok([
          [
            {
              id: 9,
              user: { login: "carol" },
              state: "APPROVED",
              body: "LGTM",
              submitted_at: "2026-12-02T01:00:00Z",
              html_url: "https://github.com/acme/widget/pull/42#pullrequestreview-9",
            },
            {
              id: 10,
              user: { login: "dave" },
              state: "PENDING",
              body: "",
              submitted_at: null,
              html_url: "https://github.com/acme/widget/pull/42#pullrequestreview-10",
            },
          ],
        ])
      }
      if (args.some((arg) => arg.includes("/pulls/42/comments"))) {
        return ok([
          [
            {
              id: 101,
              pull_request_review_id: 9,
              user: { login: "carol" },
              body: "Can we cover this branch?",
              path: "src/a.ts",
              line: 12,
              original_line: 12,
              side: "RIGHT",
              created_at: "2026-12-02T01:00:00Z",
              updated_at: "2026-12-02T01:00:00Z",
              html_url: "https://github.com/acme/widget/pull/42#discussion_r101",
              in_reply_to_id: null,
            },
          ],
        ])
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.conversation("/repo", 42)
    expect(result).toEqual({
      ok: true,
      comments: [
        {
          id: 1,
          author: { login: "alice", name: null },
          body: "Thanks!",
          createdAt: "2026-12-02T00:00:00Z",
          updatedAt: "2026-12-02T00:00:00Z",
          url: "https://github.com/acme/widget/pull/42#issuecomment-1",
          association: "MEMBER",
        },
      ],
      reviews: [
        {
          id: 9,
          author: { login: "carol", name: null },
          state: "APPROVED",
          body: "LGTM",
          submittedAt: "2026-12-02T01:00:00Z",
          url: "https://github.com/acme/widget/pull/42#pullrequestreview-9",
          comments: [
            {
              id: 101,
              author: { login: "carol", name: null },
              body: "Can we cover this branch?",
              createdAt: "2026-12-02T01:00:00Z",
              updatedAt: "2026-12-02T01:00:00Z",
              url: "https://github.com/acme/widget/pull/42#discussion_r101",
              replyToId: null,
              path: "src/a.ts",
              line: 12,
              originalLine: 12,
              side: "RIGHT",
            },
          ],
        },
      ],
    })
  })
})

describe("GitHubService mutations", () => {
  const repoView = ok({ nameWithOwner: "acme/widget", url: "https://github.com/github.example/acme/widget".replace("/github.example", "github.com") })

  it("submits a review with inline comments and commit id", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("--method") && args.includes("POST")) {
        expect(args.some((arg) => arg.endsWith("/pulls/42/reviews"))).toBe(true)
        return ok({ id: 77 })
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.submitReview({
      directory: "/repo",
      number: 42,
      commitId: "abc123",
      event: "REQUEST_CHANGES",
      body: "  Please fix the cache.  ",
      comments: [
        { path: "src/a.ts", line: 12, side: "RIGHT", body: "  Bound this cache.  " },
        {
          path: "src/a.ts",
          line: 16,
          side: "RIGHT",
          startLine: 12,
          startSide: "RIGHT",
          body: "Keep this range together.",
        },
        { path: "src/b.ts", line: 3, side: "LEFT", body: "   " },
      ],
    })
    expect(result).toEqual({ ok: true })
    const post = runner.calls.find((call) => call.args.includes("POST"))
    expect(post?.args).toContain("--input")
    expect(post?.args).toContain("-")
    expect(JSON.parse(post!.options.input!)).toEqual({
      commit_id: "abc123",
      event: "REQUEST_CHANGES",
      body: "Please fix the cache.",
      comments: [
        { path: "src/a.ts", line: 12, side: "RIGHT", body: "Bound this cache." },
        {
          path: "src/a.ts",
          line: 16,
          side: "RIGHT",
          start_line: 12,
          start_side: "RIGHT",
          body: "Keep this range together.",
        },
      ],
    })
  })

  it("omits an empty body for comment-only or approval reviews", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("POST")) return ok({})
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.submitReview({
      directory: "/repo",
      number: 42,
      commitId: "abc123",
      event: "APPROVE",
      body: "",
      comments: [],
    })
    expect(result).toEqual({ ok: true })
    const post = runner.calls.find((call) => call.args.includes("POST"))
    expect(JSON.parse(post!.options.input!)).toEqual({
      commit_id: "abc123",
      event: "APPROVE",
    })
  })

  it("requires a summary when requesting changes", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      throw new Error("should not post")
    })
    const service = createGitHubService(runner)
    const result = await service.submitReview({
      directory: "/repo",
      number: 42,
      commitId: "abc123",
      event: "REQUEST_CHANGES",
      body: "   ",
      comments: [],
    })
    expect(result.ok).toBe(false)
    expect(runner.calls.some((call) => call.args.includes("POST"))).toBe(false)
  })

  it("rejects an empty comment review before calling gh", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      throw new Error("should not post")
    })
    const service = createGitHubService(runner)
    const result = await service.submitReview({
      directory: "/repo",
      number: 42,
      commitId: "abc123",
      event: "COMMENT",
      body: "   ",
      comments: [],
    })
    expect(result.ok).toBe(false)
    expect(runner.calls.some((call) => call.args.includes("POST"))).toBe(false)
  })

  it("replies to a thread comment", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("POST")) {
        expect(args.some((arg) => arg.endsWith("/pulls/42/comments/101/replies"))).toBe(true)
        return ok({ id: 103 })
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.replyToThread({
      directory: "/repo",
      number: 42,
      commentId: 101,
      body: "  Fixed in latest commit. ",
    })
    expect(result).toEqual({ ok: true })
    const post = runner.calls.find((call) => call.args.includes("POST"))
    expect(JSON.parse(post!.options.input!)).toEqual({ body: "Fixed in latest commit." })
  })

  it("resolves and unresolves threads with GraphQL", async () => {
    const queries: string[] = []
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("graphql")) {
        const q = query(args)
        queries.push(q)
        expect(vars(args).threadId).toBe("PRRT_1")
        const field = q.includes("resolveReviewThread") ? "resolveReviewThread" : "unresolveReviewThread"
        return ok({ data: { [field]: { thread: { id: "PRRT_1", isResolved: !q.includes("unresolve") } } } })
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    expect(await service.resolveThread({ directory: "/repo", threadId: "PRRT_1", resolved: true })).toEqual({ ok: true })
    expect(await service.resolveThread({ directory: "/repo", threadId: "PRRT_1", resolved: false })).toEqual({
      ok: true,
    })
    expect(queries[0]).toContain("resolveReviewThread")
    expect(queries[1]).toContain("unresolveReviewThread")
  })

  it("surfaces GraphQL errors from resolveThread", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("graphql")) {
        return ok({ errors: [{ message: "Resource not accessible by integration" }] })
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.resolveThread({ directory: "/repo", threadId: "PRRT_1", resolved: true })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain("Resource not accessible")
  })

  it("surfaces GitHub's validation detail on a 422 response", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("POST")) {
        return {
          stdout: JSON.stringify({
            message: "Unprocessable Entity",
            errors: ["Review cannot approve pull request"],
          }),
          stderr: "gh: Unprocessable Entity (HTTP 422)",
          exitCode: 1,
        }
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.submitReview({
      directory: "/repo",
      number: 42,
      commitId: "abc123",
      event: "APPROVE",
      body: "LGTM",
      comments: [],
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).toContain("Review cannot approve pull request")
    expect(result.error.message).toContain("Unprocessable Entity")
  })

  it("adds a conversation comment", async () => {
    const runner = new FakeRunner((args) => {
      if (args[0] === "repo") return repoView
      if (args.includes("POST")) {
        expect(args.some((arg) => arg.endsWith("/issues/42/comments"))).toBe(true)
        return ok({ id: 5 })
      }
      throw new Error(`unexpected call: ${args.join(" ")}`)
    })
    const service = createGitHubService(runner)
    const result = await service.addComment({ directory: "/repo", number: 42, body: " Looks good " })
    expect(result).toEqual({ ok: true })
    const post = runner.calls.find((call) => call.args.includes("POST"))
    expect(JSON.parse(post!.options.input!)).toEqual({ body: "Looks good" })
  })
})
