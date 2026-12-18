import { describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

const { parsePatch, lineForSide, anchorForRow, commentRangeForRows } = loadCjs<{
  parsePatch: (patch: string | null | undefined) => any[]
  lineForSide: (row: any, side: "LEFT" | "RIGHT") => number | null
  anchorForRow: (row: any) => { side: "LEFT" | "RIGHT"; line: number } | null
  commentRangeForRows: (rows: any[], startIndex: number, endIndex: number, side: "LEFT" | "RIGHT") => any
}>("gui/diff.js")

describe("parsePatch", () => {
  it("returns no hunks for empty or missing patches", () => {
    expect(parsePatch(null)).toEqual([])
    expect(parsePatch(undefined)).toEqual([])
    expect(parsePatch("")).toEqual([])
  })

  it("parses hunks with add, delete and context line numbers", () => {
    const patch = [
      "@@ -10,5 +10,6 @@ function example() {",
      " const a = 1",
      "-const b = 2",
      "+const b = 3",
      "+const c = 4",
      " return a + b + c",
      "}",
      "@@ -30,2 +31,2 @@",
      "-old",
      "+new",
      " same",
    ].join("\n")

    const hunks = parsePatch(patch)
    expect(hunks).toHaveLength(2)
    expect(hunks[0]).toMatchObject({
      header: "@@ -10,5 +10,6 @@ function example() {",
      section: "function example() {",
      oldStart: 10,
      oldLines: 5,
      newStart: 10,
      newLines: 6,
    })
    expect(hunks[0].rows).toEqual([
      { kind: "context", oldLine: 10, newLine: 10, content: "const a = 1" },
      { kind: "del", oldLine: 11, newLine: null, content: "const b = 2" },
      { kind: "add", oldLine: null, newLine: 11, content: "const b = 3" },
      { kind: "add", oldLine: null, newLine: 12, content: "const c = 4" },
      { kind: "context", oldLine: 12, newLine: 13, content: "return a + b + c" },
      { kind: "context", oldLine: 13, newLine: 14, content: "}" },
    ])
    expect(hunks[1].section).toBe("")
    expect(hunks[1].rows).toEqual([
      { kind: "del", oldLine: 30, newLine: null, content: "old" },
      { kind: "add", oldLine: null, newLine: 31, content: "new" },
      { kind: "context", oldLine: 31, newLine: 32, content: "same" },
    ])
  })

  it("handles new files, no-newline markers and blank lines", () => {
    const patch = [
      "@@ -0,0 +1,3 @@",
      "+first",
      "+second",
      "\\ No newline at end of file",
      "+third",
      "",
    ].join("\n")
    const hunks = parsePatch(patch)
    expect(hunks).toHaveLength(1)
    expect(hunks[0].rows).toEqual([
      { kind: "add", oldLine: null, newLine: 1, content: "first" },
      { kind: "add", oldLine: null, newLine: 2, content: "second" },
      { kind: "add", oldLine: null, newLine: 3, content: "third" },
    ])
  })

  it("supports hunk headers without explicit line counts", () => {
    const hunks = parsePatch("@@ -1 +1 @@\n-a\n+b")
    expect(hunks).toHaveLength(1)
    expect(hunks[0]).toMatchObject({ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1 })
  })
})

describe("comment ranges", () => {
  const rows = [
    { kind: "context", oldLine: 10, newLine: 10 },
    { kind: "del", oldLine: 11, newLine: null },
    { kind: "add", oldLine: null, newLine: 11 },
    { kind: "context", oldLine: 12, newLine: 12 },
  ]

  it("resolves rows on the selected side", () => {
    expect(lineForSide(rows[1], "LEFT")).toBe(11)
    expect(lineForSide(rows[1], "RIGHT")).toBeNull()
    expect(lineForSide(null, "RIGHT")).toBeNull()
  })

  it("builds same-side ranges in either drag direction", () => {
    expect(commentRangeForRows(rows, 0, 2, "RIGHT")).toEqual({ startLine: 10, line: 11 })
    expect(commentRangeForRows(rows, 3, 0, "RIGHT")).toEqual({ startLine: 10, line: 12 })
    expect(commentRangeForRows(rows, 0, 3, "LEFT")).toEqual({ startLine: 10, line: 12 })
    expect(commentRangeForRows(rows, 1, 2, "LEFT")).toEqual({ startLine: null, line: 11 })
  })

  it("returns null when no row has a line on the side", () => {
    expect(commentRangeForRows([], 0, 0, "RIGHT")).toBeNull()
    expect(commentRangeForRows([rows[2]], 0, 0, "LEFT")).toBeNull()
  })
})

describe("comment anchors", () => {
  it("anchors deletions on the old side and everything else on the new side", () => {
    expect(anchorForRow({ kind: "del", oldLine: 11, newLine: null })).toEqual({ side: "LEFT", line: 11 })
    expect(anchorForRow({ kind: "add", oldLine: null, newLine: 11 })).toEqual({ side: "RIGHT", line: 11 })
    expect(anchorForRow({ kind: "context", oldLine: 10, newLine: 10 })).toEqual({ side: "RIGHT", line: 10 })
  })

  it("falls back to the old side and returns null for rows without line numbers", () => {
    expect(anchorForRow({ kind: "context", oldLine: 7, newLine: null })).toEqual({ side: "LEFT", line: 7 })
    expect(anchorForRow({ kind: "context", oldLine: null, newLine: null })).toBeNull()
  })
})
