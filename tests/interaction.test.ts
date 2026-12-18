import { describe, expect, it, vi } from "vitest"
import { loadCjs } from "./load-cjs"

const { createInteraction, DIFF_ROW_HEIGHT } = loadCjs<{
  createInteraction: (options: { state: { scopeKey: (scope: any) => string }; notify: () => void }) => any
  DIFF_ROW_HEIGHT: number
}>("gui/interaction.js")

const scope = { serverId: "s1", directory: "/repo" }
const file = { path: "src/a.ts" }

const rows = [
  { kind: "context", oldLine: 10, newLine: 10, content: "one" },
  { kind: "del", oldLine: 11, newLine: null, content: "two" },
  { kind: "add", oldLine: null, newLine: 11, content: "two!" },
  { kind: "context", oldLine: 12, newLine: 12, content: "three" },
]

function makeInteraction() {
  const notify = vi.fn()
  const interaction = createInteraction({
    state: { scopeKey: (s: any) => `${s.serverId}\n${s.directory}` },
    notify,
  })
  return { interaction, notify }
}

function drag(interaction: any, phase: string, index = 0, extra: any = {}) {
  interaction.handleLineDrag(scope, file, "RIGHT", index, rows, 0, 3, { phase, ...extra })
}

describe("line drag selection", () => {
  it("starts a single-line dragging selection on pointer down without notifying", () => {
    const { interaction, notify } = makeInteraction()
    expect(interaction.selectionForFile(scope, file.path)).toBeNull()
    drag(interaction, "down", 0)
    expect(interaction.selectionForFile(scope, file.path)).toEqual({
      scopeKey: "s1\n/repo",
      filePath: "src/a.ts",
      side: "RIGHT",
      startLine: null,
      line: 10,
      anchorIndex: 0,
      targetIndex: 0,
      dragging: true,
    })
    expect(notify).not.toHaveBeenCalled()
  })

  it("extends the selection with move deltas and clamps to the hunk", () => {
    const { interaction, notify } = makeInteraction()
    drag(interaction, "down", 0)
    drag(interaction, "move", 0, { dy: 3 * DIFF_ROW_HEIGHT })
    let selection = interaction.selectionForFile(scope, file.path)
    expect(selection).toMatchObject({ startLine: 10, line: 12, targetIndex: 3, dragging: true })
    expect(notify).toHaveBeenCalled()
    drag(interaction, "move", 0, { dy: 100 * DIFF_ROW_HEIGHT })
    selection = interaction.selectionForFile(scope, file.path)
    expect(selection).toMatchObject({ line: 12, targetIndex: 3 })
  })

  it("keeps a finished range selection, marked as no longer dragging", () => {
    ;(globalThis as any).task = { defer: () => {} }
    const { interaction } = makeInteraction()
    drag(interaction, "down", 0)
    drag(interaction, "move", 0, { dy: 2 * DIFF_ROW_HEIGHT })
    drag(interaction, "up")
    expect(interaction.selectionForFile(scope, file.path)).toMatchObject({
      startLine: 10,
      line: 11,
      dragging: false,
    })
  })

  it("drops the selection when the drag is cancelled or did not move", () => {
    const { interaction } = makeInteraction()
    drag(interaction, "down", 0)
    drag(interaction, "up", 0, { cancelled: true })
    expect(interaction.selectionForFile(scope, file.path)).toBeNull()

    drag(interaction, "down", 0)
    drag(interaction, "up")
    expect(interaction.selectionForFile(scope, file.path)).toBeNull()
  })

  it("suppresses the click that follows a finished drag until task.defer runs", () => {
    let deferred: (() => void) | null = null
    ;(globalThis as any).task = { defer: (fn: () => void) => (deferred = fn) }
    const { interaction } = makeInteraction()
    drag(interaction, "down", 0)
    drag(interaction, "move", 0, { dy: 2 * DIFF_ROW_HEIGHT })
    drag(interaction, "up")
    expect(interaction.plusClickBlocked()).toBe(true)
    deferred!()
    expect(interaction.plusClickBlocked()).toBe(false)
  })

  it("takes hover updates once a drag is in progress and then ignores move deltas", () => {
    ;(globalThis as any).task = { defer: () => {} }
    const { interaction } = makeInteraction()
    drag(interaction, "down", 0)
    interaction.handleRowHover(scope, file.path, 2)
    expect(interaction.selectionForFile(scope, file.path)).toMatchObject({
      startLine: 10,
      line: 11,
      targetIndex: 2,
    })
    drag(interaction, "move", 0, { dy: 3 * DIFF_ROW_HEIGHT })
    expect(interaction.selectionForFile(scope, file.path)).toMatchObject({ targetIndex: 2 })
    drag(interaction, "up")
    expect(interaction.selectionForFile(scope, file.path)).toMatchObject({ startLine: 10, line: 11 })
    expect(interaction.plusClickBlocked()).toBe(true)
  })

  it("ignores drags for other files or sides while one is active", () => {
    const { interaction } = makeInteraction()
    drag(interaction, "down", 0)
    interaction.handleLineDrag(
      scope,
      { path: "src/other.ts" },
      "RIGHT",
      3,
      rows,
      0,
      3,
      { phase: "move", dy: 2 * 18 },
    )
    expect(interaction.selectionForFile(scope, file.path)).toMatchObject({ targetIndex: 0 })
  })
})

describe("selection lookup and clearing", () => {
  it("only matches the selection's own scope and file", () => {
    const { interaction } = makeInteraction()
    drag(interaction, "down", 0)
    expect(interaction.selectionForFile({ serverId: "s1", directory: "/other" }, file.path)).toBeNull()
    expect(interaction.selectionForFile(scope, "src/other.ts")).toBeNull()
    expect(interaction.selectionForFile(scope, file.path)).toMatchObject({ line: 10 })
  })

  it("cancelSelection drops the selection and notifies; clearSelection stays quiet", () => {
    const { interaction, notify } = makeInteraction()
    drag(interaction, "down", 0)
    interaction.clearSelection()
    expect(interaction.selectionForFile(scope, file.path)).toBeNull()
    expect(notify).not.toHaveBeenCalled()

    drag(interaction, "down", 0)
    interaction.cancelSelection()
    expect(interaction.selectionForFile(scope, file.path)).toBeNull()
    expect(notify).toHaveBeenCalled()
  })

  it("prunes only the selection whose file left the review", () => {
    const { interaction } = makeInteraction()
    drag(interaction, "down", 0)
    interaction.pruneSelection("s1\n/repo", new Set(["src/other.ts"]))
    expect(interaction.selectionForFile(scope, file.path)).toBeNull()

    drag(interaction, "down", 0)
    interaction.pruneSelection("s1\n/repo", new Set([file.path]))
    expect(interaction.selectionForFile(scope, file.path)).toMatchObject({ line: 10 })
  })
})
