export type DiffRowKind = "context" | "add" | "del"

export interface DiffRow {
  kind: DiffRowKind
  oldLine: number | null
  newLine: number | null
  content: string
}

export interface DiffHunk {
  header: string
  section: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  rows: DiffRow[]
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

/** Parses the unified-diff `patch` field GitHub returns for a pull request file. */
export function parsePatch(patch: string | null | undefined): DiffHunk[] {
  if (!patch) return []
  const hunks: DiffHunk[] = []
  let current: DiffHunk | null = null
  let oldLine = 0
  let newLine = 0

  for (const line of patch.split(/\r?\n/)) {
    const header = HUNK_HEADER.exec(line)
    if (header) {
      if (current) hunks.push(current)
      const oldStart = Number(header[1])
      const oldLines = header[2] === undefined ? 1 : Number(header[2])
      const newStart = Number(header[3])
      const newLines = header[4] === undefined ? 1 : Number(header[4])
      current = {
        header: line,
        section: (header[5] ?? "").trim(),
        oldStart,
        oldLines,
        newStart,
        newLines,
        rows: [],
      }
      oldLine = oldStart
      newLine = newStart
      continue
    }
    if (!current) continue
    if (line === "") continue
    if (line.startsWith("\\")) continue

    const marker = line[0]
    const content = line.slice(1)
    if (marker === "+") {
      current.rows.push({ kind: "add", oldLine: null, newLine, content })
      newLine++
    } else if (marker === "-") {
      current.rows.push({ kind: "del", oldLine, newLine: null, content })
      oldLine++
    } else if (marker === " ") {
      current.rows.push({ kind: "context", oldLine, newLine, content })
      oldLine++
      newLine++
    } else if (marker === "@" && line.startsWith("@@")) {
      // Not a valid hunk header; ignore stray marker.
      continue
    } else {
      current.rows.push({ kind: "context", oldLine, newLine, content: line })
      oldLine++
      newLine++
    }
  }
  if (current) hunks.push(current)
  return hunks
}
