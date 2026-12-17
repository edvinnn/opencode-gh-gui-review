import { spawn } from "node:child_process"
import type { PrError } from "../rpc"

export interface GhResult {
  stdout: string
  stderr: string
  exitCode: number | null
  spawnError?: string
  timedOut?: boolean
  aborted?: boolean
}

export interface GhRunOptions {
  cwd: string
  signal?: AbortSignal
  input?: string
  timeoutMs?: number
}

export interface GhRunner {
  run(args: string[], options: GhRunOptions): Promise<GhResult>
}

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 60_000

/** Runs the real `gh` binary for the current process. */
export const nodeGhRunner: GhRunner = {
  run(args, options) {
    return new Promise<GhResult>((resolve) => {
      let child: ReturnType<typeof spawn>
      try {
        child = spawn("gh", args, {
          cwd: options.cwd,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        })
      } catch (error) {
        resolve({
          stdout: "",
          stderr: "",
          exitCode: null,
          spawnError: error instanceof Error ? (error as NodeJS.ErrnoException).code ?? error.message : String(error),
        })
        return
      }

      let stdout = ""
      let stderr = ""
      let settled = false
      let timedOut = false
      let overflowed = false

      const finish = (result: GhResult) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        options.signal?.removeEventListener("abort", onAbort)
        resolve(result)
      }

      const kill = () => {
        if (!child.killed) child.kill("SIGTERM")
        const force = setTimeout(() => {
          if (!child.killed) child.kill("SIGKILL")
        }, 1500)
        force.unref?.()
      }

      let aborted = false
      const onAbort = () => {
        aborted = true
        kill()
      }
      if (options.signal) {
        if (options.signal.aborted) onAbort()
        else options.signal.addEventListener("abort", onAbort, { once: true })
      }

      const timer = setTimeout(() => {
        timedOut = true
        kill()
      }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      timer.unref?.()

      child.stdout?.setEncoding("utf8")
      child.stderr?.setEncoding("utf8")
      child.stdout?.on("data", (chunk: string) => {
        stdout += chunk
        if (stdout.length > MAX_OUTPUT_BYTES && !overflowed) {
          overflowed = true
          kill()
        }
      })
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk
        if (stderr.length > MAX_OUTPUT_BYTES) stderr = stderr.slice(0, MAX_OUTPUT_BYTES)
      })
      child.on("error", (error) => {
        finish({
          stdout,
          stderr,
          exitCode: null,
          spawnError: (error as NodeJS.ErrnoException).code ?? error.message,
        })
      })
      child.on("close", (code) => {
        finish({
          stdout,
          stderr,
          exitCode: code,
          ...(timedOut ? { timedOut: true } : {}),
          ...(aborted ? { aborted: true } : {}),
          ...(overflowed ? { spawnError: "OUTPUT_OVERFLOW" } : {}),
        })
      })
      child.stdin?.on("error", () => {})
      if (options.input !== undefined) child.stdin?.end(options.input)
      else child.stdin?.end()
    })
  },
}

export type PrErrorCode = PrError["code"]

export class GhCommandError extends Error {
  readonly code: PrErrorCode
  readonly hint: string | null

  constructor(code: PrErrorCode, message: string, hint: string | null = null) {
    super(message)
    this.name = "GhCommandError"
    this.code = code
    this.hint = hint
  }

  toPrError(): PrError {
    return { code: this.code, message: this.message, hint: this.hint }
  }
}

export function toPrError(error: unknown): PrError {
  if (error instanceof GhCommandError) return error.toPrError()
  return {
    code: "unknown",
    message: error instanceof Error ? error.message : String(error),
    hint: null,
  }
}

export function errorResult(error: unknown): { ok: false; error: PrError } {
  return { ok: false, error: toPrError(error) }
}

const ANSI = /\u001b\[[0-9;]*m/g

function cleanOutput(text: string) {
  return text.replace(ANSI, "").replace(/\r\n/g, "\n")
}

function failureMessage(result: GhResult) {
  const raw = cleanOutput(result.stderr.trim() || result.stdout.trim())
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
  const body = lines.filter((line) => !/^hint:/i.test(line))
  return body.join(" ").slice(0, 800)
}

function apiErrorDetail(stdout: string): string | null {
  const text = cleanOutput(stdout.trim())
  if (!text.startsWith("{")) return null
  try {
    const parsed = JSON.parse(text) as { message?: unknown; errors?: unknown }
    const message = typeof parsed.message === "string" ? parsed.message.trim() : ""
    const errors: unknown[] = Array.isArray(parsed.errors)
      ? parsed.errors
      : parsed.errors != null
        ? [parsed.errors]
        : []
    const details: string[] = []
    for (const entry of errors) {
      if (typeof entry === "string" && entry.trim()) {
        details.push(entry.trim())
      } else if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>
        const entryMessage = typeof record.message === "string" ? record.message.trim() : ""
        const field = typeof record.field === "string" ? record.field.trim() : ""
        const code = typeof record.code === "string" ? record.code.trim() : ""
        const textValue = entryMessage || code
        if (textValue) details.push(field && !textValue.toLowerCase().includes(field.toLowerCase()) ? `${field}: ${textValue}` : textValue)
      }
    }
    if (details.length > 0) return message ? `${details.join("; ")} (${message})` : details.join("; ")
    return message || null
  } catch {
    return null
  }
}

function classifyFailure(result: GhResult): GhCommandError {
  if (result.spawnError === "ENOENT" || result.spawnError === "EACCES") {
    return new GhCommandError(
      "gh-missing",
      "GitHub CLI (gh) is not installed or not available on PATH.",
      "Install it from https://cli.github.com/, run `gh auth login` in a terminal, then refresh.",
    )
  }
  if (result.spawnError === "OUTPUT_OVERFLOW") {
    return new GhCommandError("api", "The gh response was too large to load.", "Try again or open the PR on GitHub.")
  }
  if (result.aborted) {
    return new GhCommandError("unknown", "The gh command was cancelled.")
  }
  if (result.timedOut) {
    return new GhCommandError(
      "timeout",
      "The gh command timed out.",
      "Check your network connection and try again.",
    )
  }
  if (result.spawnError) {
    return new GhCommandError("unknown", `Could not run gh: ${result.spawnError}`)
  }

  const raw = cleanOutput(result.stderr.trim() || result.stdout.trim())
  const combined = cleanOutput([result.stderr, result.stdout].filter(Boolean).join("\n"))
  const lower = combined.toLowerCase()
  const message = failureMessage(result)
  const detail = apiErrorDetail(result.stdout)
  const fallback = message || `gh exited with code ${result.exitCode ?? "unknown"}`

  if (lower.includes("not a git repository")) {
    return new GhCommandError(
      "not-git",
      "This session is not inside a git repository.",
      "Open a session in a git repository with a GitHub remote.",
    )
  }

  if (lower.includes("no pull requests found")) {
    const match = raw.match(/no pull requests found for branch ["']?([^"'\n]+)["']?/i)
    const branch = match?.[1]?.trim()
    return new GhCommandError(
      "no-pr",
      branch ? `No pull request found for branch \`${branch}\`.` : "No pull request found for the current branch.",
      "Push the branch and open a pull request on GitHub, then refresh.",
    )
  }

  if (
    lower.includes("gh auth login") ||
    lower.includes("not logged into any") ||
    lower.includes("authentication required") ||
    lower.includes("requires authentication") ||
    lower.includes("bad credentials") ||
    lower.includes("http 401") ||
    lower.includes("must authenticate")
  ) {
    return new GhCommandError(
      "unauthenticated",
      "GitHub CLI is not signed in.",
      "Run `gh auth login` in a terminal, then refresh.",
    )
  }

  if (/\(HTTP 422\)/i.test(result.stderr) && detail) {
    return new GhCommandError("api", detail)
  }

  if (lower.includes("could not resolve to a pullrequest") || lower.includes("http 404") || lower.includes("not found")) {
    return new GhCommandError(
      "not-found",
      "Pull request could not be found.",
      "It may have been deleted, or you may not have access to the repository.",
    )
  }

  if (lower.includes("rate limit")) {
    return new GhCommandError("api", "GitHub API rate limit exceeded.", "Wait a few minutes and try again.")
  }

  return new GhCommandError("api", fallback, null)
}

/** Runs gh and returns its result, throwing a classified GhCommandError on failure. */
export async function runGh(runner: GhRunner, args: string[], options: GhRunOptions): Promise<string> {
  const result = await runner.run(args, options)
  if (result.spawnError || result.timedOut || result.exitCode !== 0) {
    throw classifyFailure(result)
  }
  return result.stdout
}

/** Runs gh and parses its stdout as JSON. */
export async function runGhJson<T>(runner: GhRunner, args: string[], options: GhRunOptions): Promise<T> {
  const stdout = await runGh(runner, args, options)
  try {
    return JSON.parse(stdout) as T
  } catch {
    throw new GhCommandError("api", "Unexpected response from gh: could not parse JSON.")
  }
}
