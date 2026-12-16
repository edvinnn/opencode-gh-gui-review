import type { IconName } from "@opencode/plugin/gui"
import type { Check, PrError, PrFile, PrSummary, Reviewer } from "../rpc"

export function formatRelativeTime(value: string | null | undefined): string {
  if (!value) return ""
  const time = Date.parse(value)
  if (Number.isNaN(time)) return ""
  const diffMs = Date.now() - time
  const future = diffMs < 0
  const seconds = Math.max(1, Math.floor(Math.abs(diffMs) / 1000))
  const format = (amount: number, unit: string) => `${amount} ${unit}${amount === 1 ? "" : "s"}${future ? " from now" : " ago"}`
  if (seconds < 60) return future ? "in a moment" : "just now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return format(minutes, "minute")
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return format(hours, "hour")
  const days = Math.floor(hours / 24)
  if (days < 30) return format(days, "day")
  const date = new Date(time)
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }).format(date)
}

export function formatAbsoluteTime(value: string | null | undefined): string {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleString()
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

export function fileStatusLetter(status: PrFile["status"]): string {
  switch (status) {
    case "added":
      return "A"
    case "removed":
      return "D"
    case "renamed":
      return "R"
    case "copied":
      return "C"
    case "modified":
    case "changed":
      return "M"
    case "unchanged":
      return "U"
    default:
      return "?"
  }
}

export function fileStatusClass(status: PrFile["status"]): string {
  switch (status) {
    case "added":
      return "added"
    case "removed":
      return "removed"
    case "renamed":
    case "copied":
      return "renamed"
    default:
      return "modified"
  }
}

export interface CheckSummary {
  passing: number
  failing: number
  pending: number
  neutral: number
  total: number
  tone: "success" | "failure" | "pending" | "none"
  label: string
}

export function summarizeChecks(checks: readonly Check[]): CheckSummary {
  let passing = 0
  let failing = 0
  let pending = 0
  let neutral = 0
  for (const check of checks) {
    if (check.state === "success") passing++
    else if (check.state === "failure") failing++
    else if (check.state === "pending") pending++
    else neutral++
  }
  const total = checks.length
  const tone = total === 0 ? "none" : failing > 0 ? "failure" : pending > 0 ? "pending" : passing > 0 ? "success" : "none"
  const parts: string[] = []
  if (failing) parts.push(`${failing} failing`)
  if (pending) parts.push(`${pending} pending`)
  if (passing) parts.push(`${passing} passing`)
  if (neutral) parts.push(`${neutral} other`)
  return { passing, failing, pending, neutral, total, tone, label: total === 0 ? "No checks" : parts.join(" · ") }
}

export function checkIcon(state: Check["state"]): IconName {
  switch (state) {
    case "success":
      return "circle-check"
    case "failure":
      return "circle-x"
    case "pending":
      return "clock"
    case "neutral":
    case "skipped":
      return "minus"
    case "cancelled":
      return "close-small"
    default:
      return "circle-exclamation"
  }
}

export function reviewerLabel(reviewer: Reviewer): string {
  return reviewer.kind === "team" ? `${reviewer.name} (team)` : reviewer.name
}

export function reviewerStateLabel(reviewer: Reviewer): string {
  switch (reviewer.state) {
    case "approved":
      return "approved"
    case "changes_requested":
      return "changes requested"
    case "commented":
      return "commented"
    case "dismissed":
      return "dismissed"
    case "requested":
      return "requested"
  }
}

export function reviewDecisionLabel(decision: string | null): string | null {
  switch (decision) {
    case "APPROVED":
      return "Approved"
    case "CHANGES_REQUESTED":
      return "Changes requested"
    case "REVIEW_REQUIRED":
      return "Review required"
    default:
      return null
  }
}

export function prStateLabel(pr: PrSummary): string {
  if (pr.isDraft) return "Draft"
  if (pr.state === "open") return "Open"
  if (pr.state === "merged") return "Merged"
  return "Closed"
}

export function prStateClass(pr: PrSummary): string {
  if (pr.isDraft) return "draft"
  return pr.state
}

export function formatPrError(error: PrError): string {
  return error.hint ? `${error.message} ${error.hint}` : error.message
}

export function initials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return "?"
  const parts = trimmed.split(/[\s_-]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return trimmed.slice(0, 2).toUpperCase()
}
