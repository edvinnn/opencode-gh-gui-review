import type { PrSummary, ReviewThread } from "../rpc"
import { summarizeChecks } from "./format"

function branchText(pr: PrSummary): string {
  const cross = pr.isCrossRepository ? " (from a fork)" : ""
  return `${pr.headRefName} → ${pr.baseRefName}${cross}`
}

function prFacts(pr: PrSummary, unresolvedThreads?: number): string[] {
  const checks = summarizeChecks(pr.checks)
  const lines = [
    `Repository: ${pr.owner}/${pr.repo} (${pr.url})`,
    `Branch: ${branchText(pr)}`,
    `State: ${pr.isDraft ? "draft " : ""}${pr.state}`,
    `Size: ${pr.changedFiles} files, +${pr.additions} −${pr.deletions}, ${pr.commits.length} commits`,
  ]
  if (pr.checks.length > 0) lines.push(`Checks: ${checks.label}`)
  if (unresolvedThreads !== undefined) lines.push(`Review threads: ${unresolvedThreads} unresolved`)
  return lines
}

function ghHint(pr: PrSummary): string {
  const repo = `${pr.owner}/${pr.repo}`
  return [
    "Use the GitHub CLI (`gh`) in this repository to inspect the pull request itself rather than relying only on this summary.",
    `Useful commands: \`gh pr view ${pr.number} --repo ${repo} --json title,body,files,commits,statusCheckRollup\`, \`gh pr diff ${pr.number} --repo ${repo}\`, and \`gh api repos/${repo}/pulls/${pr.number}/files\` / review comments as needed.`,
  ].join(" ")
}

/** Prompt inserted into the composer for a PR-level AI review. */
export function buildReviewPrompt(pr: PrSummary, unresolvedThreads: number): string {
  return [
    `Please review pull request #${pr.number}: "${pr.title}".`,
    ...prFacts(pr, unresolvedThreads),
    "",
    ghHint(pr),
    "Review the PR changes for correctness, regressions, security issues, and missing tests. Report concrete findings with file paths and line numbers. Do not modify files yet.",
  ].join("\n")
}

function truncate(text: string, limit = 2000): string {
  const trimmed = text.trim()
  if (trimmed.length <= limit) return trimmed
  return `${trimmed.slice(0, limit)}\n… (truncated)`
}

/** Prompt inserted into the composer to address one inline review thread. */
export function buildThreadPrompt(pr: PrSummary, thread: ReviewThread): string {
  const side = thread.side ? ` (${thread.side} side)` : ""
  const location = `${thread.path}:${thread.line ?? thread.originalLine ?? "?"}${side}`
  const lines = [
    `Address this review thread on pull request #${pr.number}: "${pr.title}".`,
    ...prFacts(pr),
    `Thread location: ${location}`,
    "",
    "Thread:",
    ...thread.comments.map((comment) => {
      const author = comment.author?.login ?? "ghost"
      return `@${author}: ${truncate(comment.body)}`
    }),
    "",
    ghHint(pr),
    "Use the thread and the PR context to make the requested change in this workspace. If the comment is already addressed or does not apply, explain why instead. Run relevant checks or tests afterwards.",
  ]
  return lines.join("\n")
}
