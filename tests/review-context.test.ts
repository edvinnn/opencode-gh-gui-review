import { describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

const {
  parseCommentBody,
  buildContext,
  buildSuggestionDiff,
} = loadCjs<{
  parseCommentBody: (body: string) => any[]
  buildContext: (item: any) => any
  buildSuggestionDiff: (item: any, suggestion: any) => any
}>("gui/review-context.js")

const diffHunk = [
  "@@ -132,11 +132,11 @@",
  "   private selectCachedAccount() {",
  "     const accounts = this.msal?.getAllAccounts() ?? []",
  "     const active = this.msal?.getActiveAccount()",
  "-    return active && accounts.some(account => account.homeAccountId === active.homeAccountId)",
  "-      ? active",
  "-      : accounts.length === 1",
  "-        ? accounts[0]",
  "-        : undefined",
  "+    return active && accounts.some(account => account.homeAccountId === active.homeAccountId)",
  "+      ? active",
  "+      : accounts.length === 1",
  "+        ? accounts[0]",
  "+        : undefined",
  "   }",
  " ",
  "   private requireMsal(): IPublicClientApplication {",
].join("\n")

const thread = {
  path: "packages/shell-services/src/lib/login/entra-auth.client.ts",
  line: 139,
  originalLine: 139,
  startLine: 135,
  side: "RIGHT",
  diffHunk,
}

describe("parseCommentBody", () => {
  it("splits markdown from suggestion blocks", () => {
    const body = [
      "Prevent logout from selecting a different cached account",
      "",
      "```suggestion",
      "return active ? active : undefined",
      "```",
      "",
      "Trailing note",
    ].join("\n")
    expect(parseCommentBody(body)).toEqual([
      { type: "markdown", source: "Prevent logout from selecting a different cached account" },
      { type: "suggestion", code: "return active ? active : undefined" },
      { type: "markdown", source: "Trailing note" },
    ])
  })

  it("supports multiple suggestions and multiline info strings", () => {
    const body = ["```suggestion:-0+4", "first", "```", "between", "```suggestion", "second", "```"].join("\n")
    expect(parseCommentBody(body)).toEqual([
      { type: "suggestion", code: "first" },
      { type: "markdown", source: "between" },
      { type: "suggestion", code: "second" },
    ])
  })

  it("keeps suggestion examples inside ordinary fenced code blocks as markdown", () => {
    const body = ["```md", "```suggestion", "example", "```", "```"].join("\n")
    expect(parseCommentBody(body)).toEqual([{ type: "markdown", source: body }])
  })

  it("handles CRLF bodies and empty suggestion blocks", () => {
    expect(parseCommentBody("note\r\n```suggestion\r\n```")).toEqual([
      { type: "markdown", source: "note" },
      { type: "suggestion", code: "" },
    ])
  })
})

describe("buildContext", () => {
  it("selects the commented line range from the diff hunk", () => {
    const context = buildContext(thread)
    expect(context).not.toBeNull()
    expect(context.path).toBe(thread.path)
    expect(context.lineLabel).toBe("Lines 135 - 139")
    expect(context.rows).toEqual([
      {
        kind: "add",
        oldLine: null,
        newLine: 135,
        content: "    return active && accounts.some(account => account.homeAccountId === active.homeAccountId)",
      },
      { kind: "add", oldLine: null, newLine: 136, content: "      ? active" },
      { kind: "add", oldLine: null, newLine: 137, content: "      : accounts.length === 1" },
      { kind: "add", oldLine: null, newLine: 138, content: "        ? accounts[0]" },
      { kind: "add", oldLine: null, newLine: 139, content: "        : undefined" },
    ])
  })

  it("uses a single-line label and handles missing hunks", () => {
    expect(buildContext({ ...thread, startLine: null, line: 139, originalLine: 139 }).lineLabel).toBe("Line 139")
    expect(buildContext({ ...thread, diffHunk: null })).toBeNull()
  })

  it("falls back to the whole hunk when the anchor is outdated", () => {
    const context = buildContext({ ...thread, line: null, originalLine: 999, startLine: null })
    expect(context.rows.length).toBeGreaterThan(5)
    expect(context.lineLabel).toBe("Line 999")
  })
})

describe("buildSuggestionDiff", () => {
  it("renders current lines as removed, suggestion lines as added, and includes surrounding context", () => {
    const diff = buildSuggestionDiff(thread, {
      type: "suggestion",
      code: "return active && accounts.some(account => account.homeAccountId === active.homeAccountId) ? active : undefined",
    })
    expect(diff.header).toBe("@@ -132,11 +132,7 @@")
    expect(diff.rows).toEqual([
      { kind: "context", oldLine: 132, newLine: 132, content: "  private selectCachedAccount() {" },
      { kind: "context", oldLine: 133, newLine: 133, content: "    const accounts = this.msal?.getAllAccounts() ?? []" },
      { kind: "context", oldLine: 134, newLine: 134, content: "    const active = this.msal?.getActiveAccount()" },
      {
        kind: "del",
        oldLine: 135,
        newLine: null,
        content: "    return active && accounts.some(account => account.homeAccountId === active.homeAccountId)",
      },
      { kind: "del", oldLine: 136, newLine: null, content: "      ? active" },
      { kind: "del", oldLine: 137, newLine: null, content: "      : accounts.length === 1" },
      { kind: "del", oldLine: 138, newLine: null, content: "        ? accounts[0]" },
      { kind: "del", oldLine: 139, newLine: null, content: "        : undefined" },
      {
        kind: "add",
        oldLine: null,
        newLine: 135,
        content: "return active && accounts.some(account => account.homeAccountId === active.homeAccountId) ? active : undefined",
      },
      { kind: "context", oldLine: 140, newLine: 136, content: "  }" },
      { kind: "context", oldLine: 141, newLine: 137, content: "" },
      { kind: "context", oldLine: 142, newLine: 138, content: "  private requireMsal(): IPublicClientApplication {" },
    ])
  })

  it("renders additions when there is no diff hunk", () => {
    const diff = buildSuggestionDiff(
      { path: "src/a.ts", line: 12, originalLine: 12, startLine: null, side: "RIGHT", diffHunk: null },
      { type: "suggestion", code: "const b = 3\nconst c = 4" },
    )
    expect(diff.header).toBe("@@ -12,0 +12,2 @@")
    expect(diff.rows).toEqual([
      { kind: "add", oldLine: null, newLine: 12, content: "const b = 3" },
      { kind: "add", oldLine: null, newLine: 13, content: "const c = 4" },
    ])
  })

  it("matches left-side comments on old line numbers", () => {
    const leftHunk = ["@@ -10,3 +10,2 @@", " context", "-old line", " remaining"].join("\n")
    const diff = buildSuggestionDiff(
      {
        path: "src/a.ts",
        line: null,
        originalLine: 11,
        startLine: null,
        side: "LEFT",
        diffHunk: leftHunk,
      },
      { type: "suggestion", code: "" },
    )
    expect(diff.header).toBe("@@ -10,3 +10,2 @@")
    expect(diff.rows).toEqual([
      { kind: "context", oldLine: 10, newLine: 10, content: "context" },
      { kind: "del", oldLine: 11, newLine: null, content: "old line" },
      { kind: "context", oldLine: 12, newLine: 11, content: "remaining" },
    ])
    expect(buildSuggestionDiff({ ...thread, side: "RIGHT" }, { type: "suggestion", code: "replacement" }).rows).toContainEqual({
      kind: "add",
      oldLine: null,
      newLine: 135,
      content: "replacement",
    })
  })
})
