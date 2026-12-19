// Parses the unified-diff patch field GitHub returns for a pull request file.

/** @typedef {import("./types").DiffHunk} DiffHunk */
/** @typedef {import("./types").DiffRow} DiffRow */

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** @param {string | null | undefined} patch @returns {DiffHunk[]} */
function parsePatch(patch) {
    if (!patch) return [];
    /** @type {DiffHunk[]} */
    const hunks = [];
    /** @type {DiffHunk | null} */
    let current = null;
    let oldLine = 0;
    let newLine = 0;

    for (const line of patch.split(/\r?\n/)) {
        const header = HUNK_HEADER.exec(line);
        if (header) {
            if (current) hunks.push(current);
            const oldStart = Number(header[1]);
            const oldLines = header[2] === undefined ? 1 : Number(header[2]);
            const newStart = Number(header[3]);
            const newLines = header[4] === undefined ? 1 : Number(header[4]);
            current = {
                header: line,
                section: (header[5] ?? "").trim(),
                oldStart,
                oldLines,
                newStart,
                newLines,
                rows: [],
            };
            oldLine = oldStart;
            newLine = newStart;
            continue;
        }
        if (!current) continue;
        if (line === "") continue;
        if (line.startsWith("\\")) continue;

        const marker = line[0];
        const content = line.slice(1);
        if (marker === "+") {
            current.rows.push({ kind: "add", oldLine: null, newLine, content });
            newLine++;
        } else if (marker === "-") {
            current.rows.push({ kind: "del", oldLine, newLine: null, content });
            oldLine++;
        } else if (marker === " ") {
            current.rows.push({ kind: "context", oldLine, newLine, content });
            oldLine++;
            newLine++;
        } else if (marker === "@" && line.startsWith("@@")) {
            // Not a valid hunk header; ignore stray marker.
            continue;
        } else {
            current.rows.push({ kind: "context", oldLine, newLine, content: line });
            oldLine++;
            newLine++;
        }
    }
    if (current) hunks.push(current);
    return hunks;
}

/** @param {DiffRow | null | undefined} row @param {string} side @returns {number | null} */
function lineForSide(row, side) {
    if (!row) return null;
    const line = side === "LEFT" ? row.oldLine : row.newLine;
    return line == null ? null : line;
}

/**
 * The comment anchor a diff row exposes to the gutter `+` button: deletions comment on
 * the old side, everything else on the new side.
 * @param {DiffRow | null | undefined} row
 * @returns {{ side: "LEFT" | "RIGHT"; line: number } | null}
 */
function anchorForRow(row) {
    if (!row) return null;
    if (row.kind === "del" && row.oldLine != null) return { side: "LEFT", line: row.oldLine };
    if (row.newLine != null) return { side: "RIGHT", line: row.newLine };
    if (row.oldLine != null) return { side: "LEFT", line: row.oldLine };
    return null;
}

/**
 * Resolves a drag selection over `rows[startIndex..endIndex]` to a comment range on one side.
 * Rows without a line on the chosen side (additions on the old side, deletions on the new side)
 * are skipped. Returns `{ startLine, line }` with `startLine` null for a single line.
 * @param {DiffRow[] | null | undefined} rows
 * @param {number} startIndex
 * @param {number} endIndex
 * @param {string} side
 * @returns {{ startLine: number | null; line: number } | null}
 */
function commentRangeForRows(rows, startIndex, endIndex, side) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const first = Math.max(0, Math.min(rows.length - 1, Math.min(startIndex, endIndex)));
    const last = Math.max(0, Math.min(rows.length - 1, Math.max(startIndex, endIndex)));
    let min = null;
    let max = null;
    for (let index = first; index <= last; index++) {
        const line = lineForSide(rows[index], side);
        if (line == null) continue;
        if (min == null || line < min) min = line;
        if (max == null || line > max) max = line;
    }
    if (min == null || max == null) return null;
    return { startLine: min === max ? null : min, line: max };
}

module.exports = { parsePatch, lineForSide, anchorForRow, commentRangeForRows };
