import { Rpc } from "@opencode/plugin/rpc"
import { z } from "zod"

export const AuthorSchema = z.object({
  login: z.string(),
  name: z.string().nullable(),
})
export type Author = z.infer<typeof AuthorSchema>

export const ReviewerSchema = z.object({
  name: z.string(),
  kind: z.enum(["user", "team"]),
  state: z.enum(["requested", "approved", "changes_requested", "commented", "dismissed"]),
})
export type Reviewer = z.infer<typeof ReviewerSchema>

export const CheckSchema = z.object({
  name: z.string(),
  state: z.enum(["success", "failure", "pending", "neutral", "skipped", "cancelled", "unknown"]),
  description: z.string().nullable(),
  url: z.string().nullable(),
  workflow: z.string().nullable(),
})
export type Check = z.infer<typeof CheckSchema>

export const CommitSchema = z.object({
  oid: z.string(),
  headline: z.string(),
  body: z.string(),
  author: z.string(),
  date: z.string(),
  url: z.string().nullable(),
})
export type Commit = z.infer<typeof CommitSchema>

export const PrSummarySchema = z.object({
  number: z.number().int(),
  title: z.string(),
  body: z.string(),
  state: z.enum(["open", "closed", "merged"]),
  isDraft: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  mergedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  url: z.string(),
  host: z.string(),
  owner: z.string(),
  repo: z.string(),
  author: AuthorSchema.nullable(),
  baseRefName: z.string(),
  headRefName: z.string(),
  additions: z.number().int(),
  deletions: z.number().int(),
  changedFiles: z.number().int(),
  headSha: z.string(),
  baseSha: z.string(),
  mergeable: z.enum(["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
  reviewDecision: z.string().nullable(),
  reviewers: z.array(ReviewerSchema),
  checks: z.array(CheckSchema),
  labels: z.array(z.string()),
  isCrossRepository: z.boolean(),
  commits: z.array(CommitSchema),
})
export type PrSummary = z.infer<typeof PrSummarySchema>

export const PrFileSchema = z.object({
  path: z.string(),
  previousPath: z.string().nullable(),
  status: z.enum(["added", "removed", "modified", "renamed", "copied", "changed", "unchanged", "unknown"]),
  additions: z.number().int(),
  deletions: z.number().int(),
  changes: z.number().int(),
  patch: z.string().nullable(),
  sha: z.string().nullable(),
  blobUrl: z.string().nullable(),
})
export type PrFile = z.infer<typeof PrFileSchema>

export const ReviewCommentSchema = z.object({
  id: z.number().int(),
  author: AuthorSchema.nullable(),
  body: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
  replyToId: z.number().int().nullable(),
})
export type ReviewComment = z.infer<typeof ReviewCommentSchema>

export const ReviewNoteSchema = ReviewCommentSchema.extend({
  path: z.string(),
  line: z.number().int().nullable(),
  originalLine: z.number().int().nullable(),
  startLine: z.number().int().nullable(),
  side: z.enum(["LEFT", "RIGHT"]).nullable(),
  diffHunk: z.string().nullable(),
})
export type ReviewNote = z.infer<typeof ReviewNoteSchema>

export const ReviewThreadSchema = z.object({
  id: z.string(),
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  path: z.string(),
  line: z.number().int().nullable(),
  originalLine: z.number().int().nullable(),
  side: z.enum(["LEFT", "RIGHT"]).nullable(),
  startLine: z.number().int().nullable(),
  diffHunk: z.string().nullable(),
  comments: z.array(ReviewCommentSchema),
})
export type ReviewThread = z.infer<typeof ReviewThreadSchema>

export const IssueCommentSchema = z.object({
  id: z.number().int(),
  author: AuthorSchema.nullable(),
  body: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
  association: z.string().nullable(),
})
export type IssueComment = z.infer<typeof IssueCommentSchema>

export const PrReviewSchema = z.object({
  id: z.number().int(),
  author: AuthorSchema.nullable(),
  state: z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "UNKNOWN"]),
  body: z.string(),
  submittedAt: z.string().nullable(),
  url: z.string(),
  comments: z.array(ReviewNoteSchema),
})
export type PrReview = z.infer<typeof PrReviewSchema>

export const PrErrorSchema = z.object({
  code: z.enum(["gh-missing", "unauthenticated", "not-git", "no-pr", "not-found", "timeout", "api", "unknown"]),
  message: z.string(),
  hint: z.string().nullable(),
})
export type PrError = z.infer<typeof PrErrorSchema>

export const SummaryResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), pr: PrSummarySchema }),
  z.object({ ok: z.literal(false), error: PrErrorSchema }),
])
export type SummaryResult = z.infer<typeof SummaryResultSchema>

export const FilesResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), files: z.array(PrFileSchema) }),
  z.object({ ok: z.literal(false), error: PrErrorSchema }),
])
export type FilesResult = z.infer<typeof FilesResultSchema>

export const ThreadsResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), threads: z.array(ReviewThreadSchema) }),
  z.object({ ok: z.literal(false), error: PrErrorSchema }),
])
export type ThreadsResult = z.infer<typeof ThreadsResultSchema>

export const ConversationResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), comments: z.array(IssueCommentSchema), reviews: z.array(PrReviewSchema) }),
  z.object({ ok: z.literal(false), error: PrErrorSchema }),
])
export type ConversationResult = z.infer<typeof ConversationResultSchema>

export const MutationResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: PrErrorSchema }),
])
export type MutationResult = z.infer<typeof MutationResultSchema>

export const DirectoryInputSchema = z.object({ directory: z.string().min(1) })
export type DirectoryInput = z.infer<typeof DirectoryInputSchema>

export const PrInputSchema = z.object({
  directory: z.string().min(1),
  number: z.number().int().positive(),
})
export type PrInput = z.infer<typeof PrInputSchema>

export const DraftCommentInputSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  side: z.enum(["LEFT", "RIGHT"]),
  startLine: z.number().int().positive().nullable().optional(),
  startSide: z.enum(["LEFT", "RIGHT"]).nullable().optional(),
  body: z.string().trim().min(1),
})
export type DraftCommentInput = z.infer<typeof DraftCommentInputSchema>

export const SubmitReviewInputSchema = z.object({
  directory: z.string().min(1),
  number: z.number().int().positive(),
  commitId: z.string().min(1),
  event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
  body: z.string(),
  comments: z.array(DraftCommentInputSchema),
})
export type SubmitReviewInput = z.infer<typeof SubmitReviewInputSchema>

export const ReplyToThreadInputSchema = z.object({
  directory: z.string().min(1),
  number: z.number().int().positive(),
  commentId: z.number().int().positive(),
  body: z.string().trim().min(1),
})
export type ReplyToThreadInput = z.infer<typeof ReplyToThreadInputSchema>

export const ResolveThreadInputSchema = z.object({
  directory: z.string().min(1),
  threadId: z.string().min(1),
  resolved: z.boolean(),
})
export type ResolveThreadInput = z.infer<typeof ResolveThreadInputSchema>

export const AddCommentInputSchema = z.object({
  directory: z.string().min(1),
  number: z.number().int().positive(),
  body: z.string().trim().min(1),
})
export type AddCommentInput = z.infer<typeof AddCommentInputSchema>

export const GhReviewRpc = Rpc.define({
  id: "gh-review",
  methods: {
    summary: { input: DirectoryInputSchema, output: SummaryResultSchema },
    files: { input: PrInputSchema, output: FilesResultSchema },
    threads: { input: PrInputSchema, output: ThreadsResultSchema },
    conversation: { input: PrInputSchema, output: ConversationResultSchema },
    submitReview: { input: SubmitReviewInputSchema, output: MutationResultSchema },
    replyToThread: { input: ReplyToThreadInputSchema, output: MutationResultSchema },
    resolveThread: { input: ResolveThreadInputSchema, output: MutationResultSchema },
    addComment: { input: AddCommentInputSchema, output: MutationResultSchema },
  },
  events: {},
})
