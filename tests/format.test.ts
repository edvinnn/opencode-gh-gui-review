import { describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

const format = loadCjs<{
  formatLineRange: (startLine: number | null | undefined, line: number | null | undefined) => string
  formatCommentLocation: (
    path: string,
    startLine: number | null | undefined,
    line: number | null | undefined,
    side?: "LEFT" | "RIGHT" | null,
  ) => string
}>("gui/format.js")

describe("comment location formatting", () => {
  it("formats single lines and ranges", () => {
    expect(format.formatLineRange(null, 12)).toBe("12")
    expect(format.formatLineRange(12, 12)).toBe("12")
    expect(format.formatLineRange(10, 12)).toBe("10–12")
  })

  it("includes side labels", () => {
    expect(format.formatCommentLocation("src/a.ts", null, 12, "RIGHT")).toBe("src/a.ts:12 · new side")
    expect(format.formatCommentLocation("src/a.ts", 10, 12, "LEFT")).toBe("src/a.ts:10–12 · old side")
    expect(format.formatCommentLocation("src/a.ts", 10, 12)).toBe("src/a.ts:10–12")
  })
})
