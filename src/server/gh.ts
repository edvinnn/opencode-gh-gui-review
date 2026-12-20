import { spawn } from "node:child_process"
import { accessSync, constants, statSync } from "node:fs"
import type { PrError } from "../rpc"

export type CwdErrorReason = "missing" | "not-directory" | "unreadable"

export interface GhResult {
  stdout: string
  stderr: string
  exitCode: number | null
  spawnError?: string
  spawnErrorSyscall?: string
  spawnErrorPath?: string
  cwd?: string
  cwdError?: CwdErrorReason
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

/** Checks that a session directory exists, is a directory, and is accessible. */
export function validateCwd(cwd: string): CwdErrorReason | null {
  let stats
  try {
    stats = statSync(cwd)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT") return "missing"
    if (code === "ENOTDIR") return "not-directory"
    return "unreadable"
  }
  if (!stats.isDirectory()) return "not-directory"
  try {
    accessSync(cwd, constants.R_OK | constants.X_OK)
  } catch {
    return "unreadable"
  }
  return null
}

function cwdErrno(reason: CwdErrorReason): string {
  switch (reason) {
    case "missing":
      return "ENOENT"
    case "not-directory":
      return "ENOTDIR"
    case "unreadable":
      return "EACCES"
  }
}

function spawnFailureResult(
  error: unknown,
  cwd: string,
  base?: Pick<GhResult, "stdout" | "stderr">,
): GhResult {
  const errno = error as (NodeJS.ErrnoException & { syscall?: unknown; path?: unknown }) | null
  const spawnError =
    errno && typeof errno.code === "string"
      ? errno.code
      : error instanceof Error
        ? error.message
        : String(error)
  const spawnErrorSyscall = errno && typeof errno.syscall === "string" ? errno.syscall : undefined
  const spawnErrorPath = errno && typeof errno.path === "string" ? errno.path : undefined
  const result: GhResult = {
    stdout: base?.stdout ?? "",
    stderr: base?.stderr ?? "",
    exitCode: null,
    spawnError,
    cwd,
    ...(spawnErrorSyscall ? { spawnErrorSyscall } : {}),
    ...(spawnErrorPath ? { spawnErrorPath } : {}),
  }
  if (
    spawnError === "ENOENT" ||
    spawnError === "EACCES" ||
    spawnError === "EPERM" ||
    spawnError === "ENOTDIR"
  ) {
    const cwdError = validateCwd(cwd)
    if (cwdError) result.cwdError = cwdError
  }
  return result
}

/** Runs the real `gh` binary for the current process. */
export const nodeGhRunner: GhRunner = {
  run(args, options) {
    return new Promise<GhResult>((resolve) => {
      const cwdError = validateCwd(options.cwd)
      if (cwdError) {
        resolve({
          stdout: "",
          stderr: "",
          exitCode: null,
          spawnError: cwdErrno(cwdError),
          spawnErrorSyscall: "chdir",
          spawnErrorPath: options.cwd,
          cwd: options.cwd,
          cwdError,
        })
        return
      }

      let child: ReturnType<typeof spawn>
      try {
        child = spawn("gh", args, {
          cwd: options.cwd,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        })
      } catch (error) {
        resolve(spawnFailureResult(error, options.cwd))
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
        finish(spawnFailureResult(error, options.cwd, { stdout, stderr }))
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

function cwdFailureReason(result: GhResult): CwdErrorReason | null {
  if (result.cwdError) return result.cwdError
  if (!result.spawnError) return null
  const syscall = result.spawnErrorSyscall?.toLowerCase() ?? ""
  const isCwdFailure =
    syscall.startsWith("chdir") ||
    Boolean(result.spawnErrorPath && result.cwd && result.spawnErrorPath === result.cwd)
  if (!isCwdFailure) return null
  if (result.spawnError === "ENOTDIR") return "not-directory"
  if (result.spawnError === "EACCES" || result.spawnError === "EPERM") return "unreadable"
  return "missing"
}

function cwdFailureError(reason: CwdErrorReason, cwd?: string): GhCommandError {
  const suffix = cwd ? `: ${cwd}` : "."
  switch (reason) {
    case "missing":
      return new GhCommandError(
        "invalid-directory",
        `The session directory does not exist${suffix}`,
        "Open the session from an existing directory, or recreate it, then refresh.",
      )
    case "not-directory":
      return new GhCommandError(
        "invalid-directory",
        `The session directory is not a directory${suffix}`,
        "Open the session from a directory path instead of a file, then refresh.",
      )
    case "unreadable":
      return new GhCommandError(
        "invalid-directory",
        `The session directory is not readable by the OpenCode server${suffix}`,
        "Check the directory's permissions and that the OpenCode server can access it, then refresh.",
      )
  }
}

function classifyFailure(result: GhResult): GhCommandError {
  const cwdFailure = cwdFailureReason(result)
  if (cwdFailure) {
    const cwd =
      result.cwd ??
      (result.spawnErrorSyscall?.toLowerCase().startsWith("chdir") ? result.spawnErrorPath : undefined)
    return cwdFailureError(cwdFailure, cwd)
  }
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
