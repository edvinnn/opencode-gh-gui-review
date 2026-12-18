import type {
  AddCommentInput,
  Author,
  Check,
  Commit,
  ConversationResult,
  FilesResult,
  IssueComment,
  MutationResult,
  PrError,
  PrFile,
  PrReview,
  PrSummary,
  ReplyToThreadInput,
  ResolveThreadInput,
  ReviewComment,
  ReviewNote,
  ReviewThread,
  Reviewer,
  SubmitReviewInput,
  SummaryResult,
  ThreadsResult,
} from "../rpc"
import { GhCommandError, errorResult, nodeGhRunner, runGh, runGhJson, type GhRunner } from "./gh"

export interface RepoRef {
  host: string
  owner: string
  name: string
}

/** Parses https://<host>/<owner>/<repo>/pull/<number> (also GHES URLs) into its parts. */
export function parseRepoUrl(url: string): RepoRef | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const segments = parsed.pathname.split("/").filter(Boolean)
  const pullIndex = segments.lastIndexOf("pull")
  if (pullIndex < 2) return null
  const owner = segments[pullIndex - 2]
  const name = segments[pullIndex - 1]
  if (!owner || !name) return null
  return { host: parsed.host, owner, name }
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" ? value : null
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function nullableNum(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function normalizeAuthor(value: unknown): Author | null {
  const record = asRecord(value)
  const login = str(record.login) || str(record.name)
  if (!login) return null
  return { login, name: nullableStr(record.name) }
}

function normalizeCheck(raw: unknown): Check | null {
  const record = asRecord(raw)
  if (!record || Object.keys(record).length === 0) return null
  const type = str(record.__typename)
  if (type === "StatusContext" || (record.context != null && record.name == null)) {
    const rawState = str(record.state).toUpperCase()
    const state: Check["state"] =
      rawState === "SUCCESS"
        ? "success"
        : rawState === "FAILURE" || rawState === "ERROR"
          ? "failure"
          : rawState === "PENDING" || rawState === "EXPECTED"
            ? "pending"
            : "unknown"
    return {
      name: str(record.context) || str(record.name) || "status",
      state,
      description: nullableStr(record.description),
      url: nullableStr(record.targetUrl) ?? nullableStr(record.detailsUrl),
      workflow: null,
    }
  }

  const status = str(record.status).toUpperCase()
  const conclusion = str(record.conclusion).toUpperCase()
  let state: Check["state"]
  if (status && status !== "COMPLETED") {
    state = "pending"
  } else if (conclusion === "SUCCESS") {
    state = "success"
  } else if (
    conclusion === "FAILURE" ||
    conclusion === "TIMED_OUT" ||
    conclusion === "STARTUP_FAILURE" ||
    conclusion === "ACTION_REQUIRED"
  ) {
    state = "failure"
  } else if (conclusion === "CANCELLED") {
    state = "cancelled"
  } else if (conclusion === "SKIPPED") {
    state = "skipped"
  } else if (conclusion === "NEUTRAL") {
    state = "neutral"
  } else if (status === "COMPLETED") {
    state = "unknown"
  } else {
    state = "pending"
  }
  return {
    name: str(record.name) || str(record.context) || "check",
    state,
    description: nullableStr(record.description),
    url: nullableStr(record.detailsUrl) ?? nullableStr(record.targetUrl),
    workflow: nullableStr(record.workflowName),
  }
}

function reviewerState(state: unknown): Reviewer["state"] | null {
  switch (str(state).toUpperCase()) {
    case "APPROVED":
      return "approved"
    case "CHANGES_REQUESTED":
      return "changes_requested"
    case "COMMENTED":
      return "commented"
    case "DISMISSED":
      return "dismissed"
    default:
      return null
  }
}

function normalizeReviewers(requestRequests: unknown, latestReviews: unknown): Reviewer[] {
  const byKey = new Map<string, Reviewer>()
  for (const entry of asArray(latestReviews)) {
    const record = asRecord(entry)
    const author = normalizeAuthor(record.author)
    const state = reviewerState(record.state)
    if (!author || !state) continue
    byKey.set(`user:${author.login.toLowerCase()}`, { name: author.login, kind: "user", state })
  }
  for (const entry of asArray(requestRequests)) {
    const record = asRecord(entry)
    const reviewer = record.requestedReviewer
    const raw = record.__typename ? record : reviewer != null ? asRecord(reviewer) : record
    const type = str(raw.__typename) || str(record.__typename)
    if (type === "Team") {
      const name = str(raw.name) || str(raw.slug) || str(raw.login) || "team"
      byKey.set(`team:${name.toLowerCase()}`, { name, kind: "team", state: "requested" })
    } else {
      const name = str(raw.login) || str(raw.name)
      if (!name) continue
      byKey.set(`user:${name.toLowerCase()}`, { name, kind: "user", state: "requested" })
    }
  }
  return [...byKey.values()]
}

function normalizeCommits(raw: unknown, prUrl: string): Commit[] {
  return asArray(raw).map((entry) => {
    const record = asRecord(entry)
    const oid = str(record.oid)
    const authors = asArray(record.authors)
    const firstAuthor = asRecord(authors[0])
    const author = str(firstAuthor.login) || str(firstAuthor.name) || str(record.author) || "unknown"
    return {
      oid,
      headline: str(record.messageHeadline) || str(record.headline),
      body: str(record.messageBody) || str(record.body),
      author,
      date: str(record.committedDate) || str(record.authoredDate) || str(record.date),
      url: oid && prUrl ? `${prUrl}/commits/${oid}` : nullableStr(record.url),
    }
  })
}

function normalizeLabels(raw: unknown): string[] {
  return asArray(raw)
    .map((entry) => {
      if (typeof entry === "string") return entry
      return str(asRecord(entry).name)
    })
    .filter(Boolean)
}

function normalizeSummary(raw: Record<string, unknown>): PrSummary {
  const url = str(raw.url)
  const repo = parseRepoUrl(url)
  if (!repo) throw new GhCommandError("api", "Could not determine repository from the pull request URL.")
  const stateRaw = str(raw.state).toUpperCase()
  const state: PrSummary["state"] = stateRaw === "MERGED" ? "merged" : stateRaw === "CLOSED" ? "closed" : "open"
  const mergeableRaw = str(raw.mergeable).toUpperCase()
  const mergeable: PrSummary["mergeable"] =
    mergeableRaw === "MERGEABLE" || mergeableRaw === "CONFLICTING" ? mergeableRaw : "UNKNOWN"
  const commits = normalizeCommits(raw.commits, url)
  return {
    number: num(raw.number),
    title: str(raw.title),
    body: str(raw.body),
    state,
    isDraft: Boolean(raw.isDraft),
    createdAt: str(raw.createdAt),
    updatedAt: str(raw.updatedAt),
    mergedAt: nullableStr(raw.mergedAt),
    closedAt: nullableStr(raw.closedAt),
    url,
    host: repo.host,
    owner: repo.owner,
    repo: repo.name,
    author: normalizeAuthor(raw.author),
    baseRefName: str(raw.baseRefName),
    headRefName: str(raw.headRefName),
    additions: num(raw.additions),
    deletions: num(raw.deletions),
    changedFiles: num(raw.changedFiles, asArray(raw.files).length),
    headSha: str(raw.headRefOid),
    baseSha: str(raw.baseRefOid),
    mergeable,
    reviewDecision: nullableStr(raw.reviewDecision),
    reviewers: normalizeReviewers(raw.reviewRequests, raw.latestReviews),
    checks: asArray(raw.statusCheckRollup)
      .map(normalizeCheck)
      .filter((check): check is Check => check !== null),
    labels: normalizeLabels(raw.labels),
    isCrossRepository: Boolean(raw.isCrossRepository),
    commits,
  }
}

const PR_FIELDS = [
  "number",
  "title",
  "body",
  "state",
  "isDraft",
  "author",
  "baseRefName",
  "headRefName",
  "additions",
  "deletions",
  "changedFiles",
  "url",
  "createdAt",
  "updatedAt",
  "mergedAt",
  "closedAt",
  "reviewDecision",
  "reviewRequests",
  "latestReviews",
  "statusCheckRollup",
  "headRefOid",
  "baseRefOid",
  "mergeable",
  "labels",
  "isCrossRepository",
  "commits",
].join(",")

const FILE_STATUSES: PrFile["status"][] = [
  "added",
  "removed",
  "modified",
  "renamed",
  "copied",
  "changed",
  "unchanged",
]

function normalizeFile(raw: unknown): PrFile {
  const record = asRecord(raw)
  const statusRaw = str(record.status) as PrFile["status"]
  return {
    path: str(record.filename),
    previousPath: nullableStr(record.previous_filename),
    status: FILE_STATUSES.includes(statusRaw) ? statusRaw : "unknown",
    additions: num(record.additions),
    deletions: num(record.deletions),
    changes: num(record.changes),
    patch: nullableStr(record.patch),
    sha: nullableStr(record.sha),
    blobUrl: nullableStr(record.blob_url),
  }
}

const THREADS_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          isResolved
          isOutdated
          path
          line
          originalLine
          diffSide
          startLine
          comments(first: 100) {
            pageInfo { hasNextPage endCursor }
            nodes {
              databaseId
              author { login }
              body
              createdAt
              updatedAt
              url
              replyTo { databaseId }
            }
          }
        }
      }
    }
  }
}`

const THREAD_COMMENTS_QUERY = `query($threadId: ID!, $cursor: String) {
  node(id: $threadId) {
    ... on PullRequestReviewThread {
      comments(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          databaseId
          author { login }
          body
          createdAt
          updatedAt
          url
          replyTo { databaseId }
        }
      }
    }
  }
}`

interface RawThreadComment {
  databaseId?: number
  author?: { login?: string } | null
  body?: string
  createdAt?: string
  updatedAt?: string
  url?: string
  replyTo?: { databaseId?: number } | null
}

interface RawCommentsPage {
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }
  nodes?: RawThreadComment[]
}

interface RawThread {
  id?: string
  isResolved?: boolean
  isOutdated?: boolean
  path?: string
  line?: number | null
  originalLine?: number | null
  diffSide?: string | null
  startLine?: number | null
  comments?: RawCommentsPage
}

interface ThreadsResponse {
  repository?: {
    pullRequest?: {
      reviewThreads?: {
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }
        nodes?: RawThread[]
      }
    }
  }
}

interface ThreadCommentsResponse {
  node?: { comments?: RawCommentsPage }
}

function normalizeComment(raw: RawThreadComment): ReviewComment {
  const login = str(raw.author?.login)
  const createdAt = str(raw.createdAt)
  return {
    id: num(raw.databaseId),
    author: login ? { login, name: null } : null,
    body: str(raw.body),
    createdAt,
    updatedAt: str(raw.updatedAt) || createdAt,
    url: str(raw.url),
    replyToId: nullableNum(raw.replyTo?.databaseId),
  }
}

function normalizeThread(raw: RawThread, comments: ReviewComment[], diffHunk: string | null): ReviewThread {
  const sideRaw = str(raw.diffSide).toUpperCase()
  return {
    id: str(raw.id),
    isResolved: Boolean(raw.isResolved),
    isOutdated: Boolean(raw.isOutdated),
    path: str(raw.path),
    line: nullableNum(raw.line),
    originalLine: nullableNum(raw.originalLine),
    side: sideRaw === "LEFT" || sideRaw === "RIGHT" ? sideRaw : null,
    startLine: nullableNum(raw.startLine),
    diffHunk,
    comments,
  }
}

function normalizeIssueComment(raw: unknown): IssueComment {
  const record = asRecord(raw)
  return {
    id: num(record.id),
    author: normalizeAuthor(record.user),
    body: str(record.body),
    createdAt: str(record.created_at),
    updatedAt: str(record.updated_at),
    url: str(record.html_url),
    association: nullableStr(record.author_association),
  }
}

function normalizeReviewNote(raw: unknown): { reviewId: number | null; note: ReviewNote } {
  const record = asRecord(raw)
  const id = num(record.id)
  const sideRaw = str(record.side).toUpperCase()
  return {
    reviewId: nullableNum(record.pull_request_review_id),
    note: {
      id,
      author: normalizeAuthor(record.user),
      body: str(record.body),
      createdAt: str(record.created_at),
      updatedAt: str(record.updated_at) || str(record.created_at),
      url: str(record.html_url),
      replyToId: nullableNum(record.in_reply_to_id),
      path: str(record.path),
      line: nullableNum(record.line),
      originalLine: nullableNum(record.original_line),
      startLine: nullableNum(record.start_line),
      side: sideRaw === "LEFT" || sideRaw === "RIGHT" ? sideRaw : null,
      diffHunk: nullableStr(record.diff_hunk),
    },
  }
}

function normalizeReview(raw: unknown, comments: ReviewNote[] = []): PrReview {
  const record = asRecord(raw)
  const stateRaw = str(record.state).toUpperCase()
  const state: PrReview["state"] =
    stateRaw === "APPROVED" ||
    stateRaw === "CHANGES_REQUESTED" ||
    stateRaw === "COMMENTED" ||
    stateRaw === "DISMISSED"
      ? stateRaw
      : "UNKNOWN"
  return {
    id: num(record.id),
    author: normalizeAuthor(record.user),
    state,
    body: str(record.body),
    submittedAt: nullableStr(record.submitted_at),
    url: str(record.html_url),
    comments,
  }
}

function apiGetArgs(host: string, endpoint: string, paginate: boolean): string[] {
  const args = [
    "api",
    "--hostname",
    host,
    "-H",
    "Accept: application/vnd.github+json",
    "-H",
    "X-GitHub-Api-Version: 2022-11-28",
  ]
  if (paginate) args.push("--paginate", "--slurp")
  args.push(endpoint)
  return args
}

function apiPostArgs(host: string, endpoint: string): string[] {
  return [
    "api",
    "--hostname",
    host,
    "--method",
    "POST",
    "-H",
    "Accept: application/vnd.github+json",
    "-H",
    "X-GitHub-Api-Version: 2022-11-28",
    endpoint,
    "--input",
    "-",
  ]
}

function parseJson<T>(stdout: string, what: string): T {
  try {
    return JSON.parse(stdout) as T
  } catch {
    throw new GhCommandError("api", `Unexpected response from gh while loading ${what}.`)
  }
}

function flattenPages<T>(parsed: unknown): T[] {
  if (!Array.isArray(parsed)) return []
  if (parsed.length === 0) return []
  if (parsed.every((page) => Array.isArray(page))) return (parsed as T[][]).flat()
  return parsed as T[]
}

/** GitHub service used by the server plugin. The runner is injectable for tests. */
export function createGitHubService(runner: GhRunner = nodeGhRunner) {
  const repoCache = new Map<string, { repo: RepoRef; expires: number }>()

  async function resolveRepo(directory: string, signal?: AbortSignal): Promise<RepoRef> {
    const cached = repoCache.get(directory)
    if (cached && cached.expires > Date.now()) return cached.repo
    const data = await runGhJson<{ nameWithOwner?: string; url?: string }>(
      runner,
      ["repo", "view", "--json", "nameWithOwner,url"],
      { cwd: directory, signal },
    )
    const url = str(data.url)
    let host = ""
    try {
      host = new URL(url).host
    } catch {
      host = ""
    }
    const [owner, name] = str(data.nameWithOwner).split("/")
    if (!host || !owner || !name) {
      throw new GhCommandError("api", "Could not determine the GitHub repository for this directory.")
    }
    const repo = { host, owner, name }
    repoCache.set(directory, { repo, expires: Date.now() + 5 * 60_000 })
    return repo
  }

  async function graphql<T>(
    directory: string,
    host: string,
    query: string,
    variables: Record<string, string | number | boolean | null | undefined>,
    signal?: AbortSignal,
  ): Promise<T> {
    const args = ["api", "graphql", "--hostname", host, "-H", "Accept: application/vnd.github+json", "-f", `query=${query}`]
    for (const [key, value] of Object.entries(variables)) {
      if (value === undefined || value === null) continue
      if (typeof value === "number" || typeof value === "boolean") args.push("-F", `${key}=${value}`)
      else args.push("-f", `${key}=${value}`)
    }
    const response = await runGhJson<{ data?: T; errors?: Array<{ message?: string }> }>(runner, args, {
      cwd: directory,
      signal,
    })
    if (response.errors?.length) {
      const message = response.errors
        .map((entry) => str(entry.message))
        .filter(Boolean)
        .join("; ")
      throw new GhCommandError("api", message || "GitHub GraphQL request failed.")
    }
    if (response.data === undefined) throw new GhCommandError("api", "GitHub returned no data.")
    return response.data
  }

  async function apiGet<T>(directory: string, host: string, endpoint: string, paginate: boolean, signal?: AbortSignal) {
    const stdout = await runGh(runner, apiGetArgs(host, endpoint, paginate), { cwd: directory, signal })
    return parseJson<T>(stdout, "pull request data")
  }

  async function apiPost(directory: string, host: string, endpoint: string, payload: unknown, signal?: AbortSignal) {
    await runGh(runner, apiPostArgs(host, endpoint), {
      cwd: directory,
      signal,
      input: JSON.stringify(payload),
    })
  }

  return {
    async summary(directory: string, signal?: AbortSignal): Promise<SummaryResult> {
      try {
        const raw = await runGhJson<Record<string, unknown>>(
          runner,
          ["pr", "view", "--json", PR_FIELDS],
          { cwd: directory, signal },
        )
        return { ok: true, pr: normalizeSummary(raw) }
      } catch (error) {
        return errorResult(error)
      }
    },

    async files(directory: string, number: number, signal?: AbortSignal): Promise<FilesResult> {
      try {
        const repo = await resolveRepo(directory, signal)
        const parsed = await apiGet<unknown>(
          directory,
          repo.host,
          `repos/${repo.owner}/${repo.name}/pulls/${number}/files?per_page=100`,
          true,
          signal,
        )
        return { ok: true, files: flattenPages<unknown>(parsed).map(normalizeFile) }
      } catch (error) {
        return errorResult(error)
      }
    },

    async threads(directory: string, number: number, signal?: AbortSignal): Promise<ThreadsResult> {
      try {
        const repo = await resolveRepo(directory, signal)
        const commentsPromise = apiGet<unknown>(
          directory,
          repo.host,
          `repos/${repo.owner}/${repo.name}/pulls/${number}/comments?per_page=100`,
          true,
          signal,
        )
        const threadsPromise = (async () => {
          const rawThreads: RawThread[] = []
          let cursor: string | null | undefined = undefined
          for (let page = 0; page < 50; page++) {
            const data: ThreadsResponse = await graphql<ThreadsResponse>(
              directory,
              repo.host,
              THREADS_QUERY,
              { owner: repo.owner, repo: repo.name, number, cursor },
              signal,
            )
            const threads = data.repository?.pullRequest?.reviewThreads
            rawThreads.push(...(threads?.nodes ?? []))
            if (!threads?.pageInfo?.hasNextPage || !threads.pageInfo.endCursor) break
            cursor = threads.pageInfo.endCursor
          }
          return rawThreads
        })()
        const [reviewCommentsRaw, rawThreads] = await Promise.all([commentsPromise, threadsPromise])

        // GraphQL review threads do not expose diffHunk; REST review comments do, and comment
        // database ids match between the two APIs.
        const diffHunks = new Map<number, string>()
        for (const raw of flattenPages<unknown>(reviewCommentsRaw)) {
          const record = asRecord(raw)
          const id = nullableNum(record.id)
          const diffHunk = nullableStr(record.diff_hunk)
          if (id != null && diffHunk) diffHunks.set(id, diffHunk)
        }

        const result: ReviewThread[] = []
        for (const raw of rawThreads) {
          const comments = [...(raw.comments?.nodes ?? [])]
          let commentsPage = raw.comments?.pageInfo
          let commentCursor = commentsPage?.endCursor ?? null
          let guard = 0
          while (commentsPage?.hasNextPage && commentCursor && guard < 20) {
            guard++
            const data: ThreadCommentsResponse = await graphql<ThreadCommentsResponse>(
              directory,
              repo.host,
              THREAD_COMMENTS_QUERY,
              { threadId: str(raw.id), cursor: commentCursor },
              signal,
            )
            comments.push(...(data.node?.comments?.nodes ?? []))
            commentsPage = data.node?.comments?.pageInfo
            commentCursor = commentsPage?.endCursor ?? null
          }
          const normalizedComments = comments.map(normalizeComment)
          let diffHunk: string | null = null
          for (const comment of normalizedComments) {
            const value = diffHunks.get(comment.id)
            if (value) {
              diffHunk = value
              break
            }
          }
          result.push(normalizeThread(raw, normalizedComments, diffHunk))
        }
        return { ok: true, threads: result }
      } catch (error) {
        return errorResult(error)
      }
    },

    async conversation(directory: string, number: number, signal?: AbortSignal): Promise<ConversationResult> {
      try {
        const repo = await resolveRepo(directory, signal)
        const [issueRaw, reviewsRaw, reviewCommentsRaw] = await Promise.all([
          apiGet<unknown>(
            directory,
            repo.host,
            `repos/${repo.owner}/${repo.name}/issues/${number}/comments?per_page=100`,
            true,
            signal,
          ),
          apiGet<unknown>(
            directory,
            repo.host,
            `repos/${repo.owner}/${repo.name}/pulls/${number}/reviews?per_page=100`,
            true,
            signal,
          ),
          apiGet<unknown>(
            directory,
            repo.host,
            `repos/${repo.owner}/${repo.name}/pulls/${number}/comments?per_page=100`,
            true,
            signal,
          ),
        ])
        const notesByReview = new Map<number, ReviewNote[]>()
        for (const raw of flattenPages<unknown>(reviewCommentsRaw)) {
          const parsed = normalizeReviewNote(raw)
          if (parsed.reviewId == null) continue
          const list = notesByReview.get(parsed.reviewId) || []
          list.push(parsed.note)
          notesByReview.set(parsed.reviewId, list)
        }
        const comments = flattenPages<unknown>(issueRaw).map(normalizeIssueComment)
        const reviews = flattenPages<unknown>(reviewsRaw)
          .map((raw) => normalizeReview(raw, notesByReview.get(num(asRecord(raw).id)) || []))
          .filter((review) => review.state !== "UNKNOWN")
        return { ok: true, comments, reviews }
      } catch (error) {
        return errorResult(error)
      }
    },

    async submitReview(input: SubmitReviewInput, signal?: AbortSignal): Promise<MutationResult> {
      try {
        const repo = await resolveRepo(input.directory, signal)
        const body = input.body.trim()
        const comments = input.comments
          .map((comment) => ({ ...comment, body: comment.body.trim() }))
          .filter((comment) => comment.body.length > 0)
        if (input.event === "COMMENT" && !body && comments.length === 0) {
          throw new GhCommandError("api", "Add a review summary or at least one inline comment before submitting.")
        }
        if (input.event === "REQUEST_CHANGES" && !body) {
          throw new GhCommandError("api", "Add a review summary explaining the requested changes.")
        }
        const payload: Record<string, unknown> = {
          commit_id: input.commitId,
          event: input.event,
        }
        if (body) payload.body = body
        if (comments.length > 0) {
          payload.comments = comments.map((comment) => ({
            path: comment.path,
            line: comment.line,
            side: comment.side,
            body: comment.body,
            ...(comment.startLine != null ? { start_line: comment.startLine } : {}),
            ...(comment.startSide != null ? { start_side: comment.startSide } : {}),
          }))
        }
        await apiPost(
          input.directory,
          repo.host,
          `repos/${repo.owner}/${repo.name}/pulls/${input.number}/reviews`,
          payload,
          signal,
        )
        return { ok: true }
      } catch (error) {
        return errorResult(error)
      }
    },

    async replyToThread(input: ReplyToThreadInput, signal?: AbortSignal): Promise<MutationResult> {
      try {
        const repo = await resolveRepo(input.directory, signal)
        await apiPost(
          input.directory,
          repo.host,
          `repos/${repo.owner}/${repo.name}/pulls/${input.number}/comments/${input.commentId}/replies`,
          { body: input.body.trim() },
          signal,
        )
        return { ok: true }
      } catch (error) {
        return errorResult(error)
      }
    },

    async resolveThread(input: ResolveThreadInput, signal?: AbortSignal): Promise<MutationResult> {
      try {
        const repo = await resolveRepo(input.directory, signal)
        const mutation = input.resolved
          ? `mutation($threadId: ID!) { resolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } } }`
          : `mutation($threadId: ID!) { unresolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } } }`
        await graphql(input.directory, repo.host, mutation, { threadId: input.threadId }, signal)
        return { ok: true }
      } catch (error) {
        return errorResult(error)
      }
    },

    async addComment(input: AddCommentInput, signal?: AbortSignal): Promise<MutationResult> {
      try {
        const repo = await resolveRepo(input.directory, signal)
        await apiPost(
          input.directory,
          repo.host,
          `repos/${repo.owner}/${repo.name}/issues/${input.number}/comments`,
          { body: input.body.trim() },
          signal,
        )
        return { ok: true }
      } catch (error) {
        return errorResult(error)
      }
    },
  }
}

export type GitHubService = ReturnType<typeof createGitHubService>

// Keep the type import referenced for generated documentation/type tooling.
export type { PrError }
