// Parses GitHub suggestion blocks and builds compact context/suggestion diffs from review comment diff hunks.

const { parsePatch } = require("./diff");

const SUGGESTION_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*suggestion\b.*$/i;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;

function normalizeNewlines(text) {
    return String(text || "").replace(/\r\n?/g, "\n");
}

function isClosingFence(line, fence) {
    const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
    if (!match) return false;
    return match[1][0] === fence[0] && match[1].length >= fence.length;
}

/**
 * Splits a comment body into Markdown and ```suggestion blocks.
 * Returns segments: [{ type: "markdown", source }, { type: "suggestion", code }].
 * @param {string} body
 * @returns {Array<{ type: "markdown", source: string } | { type: "suggestion", code: string }>}
 */
function parseCommentBody(body) {
    const lines = normalizeNewlines(body).split("\n");
    /** @type {Array<{ type: "markdown", source: string } | { type: "suggestion", code: string }>} */
    const segments = [];
    const markdown = [];

    function flushMarkdown() {
        const source = markdown.join("\n").trim();
        if (source.length > 0) segments.push({ type: "markdown", source });
        markdown.length = 0;
    }

    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        const suggestionFence = SUGGESTION_FENCE.exec(line);
        if (suggestionFence) {
            const fence = suggestionFence[1];
            let close = -1;
            for (let probe = index + 1; probe < lines.length; probe++) {
                if (isClosingFence(lines[probe], fence)) {
                    close = probe;
                    break;
                }
            }
            if (close !== -1) {
                flushMarkdown();
                segments.push({
                    type: "suggestion",
                    code: lines.slice(index + 1, close).join("\n"),
                });
                index = close;
                continue;
            }
        }

        // Keep other fenced code blocks intact so a ```suggestion example inside documentation
        // or code is not mistaken for an actual GitHub suggestion.
        const fenceOpen = FENCE_OPEN.exec(line);
        if (fenceOpen) {
            const fence = fenceOpen[1];
            let close = -1;
            for (let probe = index + 1; probe < lines.length; probe++) {
                if (isClosingFence(lines[probe], fence)) {
                    close = probe;
                    break;
                }
            }
            if (close !== -1) {
                for (let probe = index; probe <= close; probe++) markdown.push(lines[probe]);
                index = close;
                continue;
            }
        }
        markdown.push(line);
    }

    flushMarkdown();
    return segments;
}

function hunkRows(diffHunk) {
    if (!diffHunk) return [];
    const hunks = parsePatch(normalizeNewlines(diffHunk));
    if (hunks.length === 0) return [];
    return hunks[0].rows || [];
}

function itemSide(item) {
    if (item.side === "LEFT") return "LEFT";
    if (item.side === "RIGHT") return "RIGHT";
    if (item.line != null) return "RIGHT";
    if (item.originalLine != null) return "LEFT";
    return "RIGHT";
}

function itemRange(item) {
    const line = item.line != null ? item.line : item.originalLine != null ? item.originalLine : null;
    const rawStart = item.startLine != null ? item.startLine : item.originalStartLine != null ? item.originalStartLine : null;
    const start = rawStart != null ? rawStart : line;
    if (line == null && start == null) return null;
    if (line == null) return { start, end: start };
    if (start == null) return { start: line, end: line };
    return { start: Math.min(start, line), end: Math.max(start, line) };
}

function selectTargetRows(rows, item) {
    const side = itemSide(item);
    const range = itemRange(item);
    if (!range || rows.length === 0) return { indices: [], rows: [], side };
    const fields = side === "LEFT" ? ["oldLine", "newLine"] : ["newLine", "oldLine"];
    for (const field of fields) {
        const indices = [];
        for (let index = 0; index < rows.length; index++) {
            const value = rows[index][field];
            if (value != null && value >= range.start && value <= range.end) indices.push(index);
        }
        if (indices.length > 0) {
            return { indices, rows: indices.map((index) => rows[index]), side };
        }
    }
    return { indices: [], rows: [], side };
}

function formatLineRange(item) {
    const range = itemRange(item);
    if (!range) return "";
    if (range.start === range.end) return `Line ${range.start}`;
    return `Lines ${range.start} - ${range.end}`;
}

/** Returns the diff-hunk rows to show as inline context for a thread or review note. */
function buildContext(item) {
    if (!item) return null;
    const rows = hunkRows(item.diffHunk);
    if (rows.length === 0) return null;
    const selection = selectTargetRows(rows, item);
    // Outdated threads can point at line numbers no longer in the hunk; show the whole hunk.
    const contextRows = selection.rows.length > 0 ? selection.rows : rows;
    return {
        path: item.path || "",
        lineLabel: formatLineRange(item),
        rows: contextRows.map((row) => ({
            kind: row.kind,
            oldLine: row.oldLine,
            newLine: row.newLine,
            content: row.content,
        })),
    };
}

function rowHasSide(row, side) {
    if (side === "LEFT") return row.oldLine != null;
    return row.newLine != null;
}

function currentLineForRow(row, side) {
    if (side === "LEFT") return row.oldLine != null ? row.oldLine : row.newLine;
    return row.newLine != null ? row.newLine : row.oldLine;
}

function suggestionLines(code) {
    if (code == null || code === "") return [];
    return normalizeNewlines(code).split("\n");
}

/**
 * Builds a GitHub-style suggestion diff: current target lines removed, suggestion lines added,
 * with up to three context rows before and after when the comment has a diff hunk.
 */
function buildSuggestionDiff(item, suggestion) {
    const context = item || {};
    const rows = hunkRows(context.diffHunk);
    const selection = selectTargetRows(rows, context);
    const side = selection.side;
    const targetRows = selection.rows;

    let beforeSource = [];
    let afterSource = [];
    if (targetRows.length > 0 && selection.indices.length > 0) {
        const first = selection.indices[0];
        const last = selection.indices[selection.indices.length - 1];
        // Only rows that exist on the current side are context; skip PR-side deletions (or
        // additions for a LEFT comment) that sit beside the target in the unified hunk.
        for (let index = first - 1; index >= 0 && beforeSource.length < 3; index--) {
            if (rowHasSide(rows[index], side)) beforeSource.unshift(rows[index]);
        }
        for (let index = last + 1; index < rows.length && afterSource.length < 3; index++) {
            if (rowHasSide(rows[index], side)) afterSource.push(rows[index]);
        }
    }

    let targetStart = null;
    if (targetRows.length > 0) {
        const firstNumber = currentLineForRow(targetRows[0], side);
        if (firstNumber != null) targetStart = firstNumber;
    }
    if (targetStart == null) {
        if (context.line != null) targetStart = context.line;
        else if (context.originalLine != null) targetStart = context.originalLine;
    }

    const before = beforeSource.map((row, index) => {
        const rowNumber = currentLineForRow(row, side);
        const number = rowNumber != null ? rowNumber : targetStart != null ? targetStart - beforeSource.length + index : null;
        return { kind: "context", oldLine: number, newLine: number, content: row.content };
    });

    const removed = targetRows.map((row, index) => {
        const rowNumber = currentLineForRow(row, side);
        const fallback = targetStart != null ? targetStart + index : null;
        return {
            kind: "del",
            oldLine: rowNumber != null ? rowNumber : fallback,
            newLine: null,
            content: row.content,
        };
    });

    const added = suggestionLines(suggestion && suggestion.code).map((content, index) => ({
        kind: "add",
        oldLine: null,
        newLine: targetStart != null ? targetStart + index : null,
        content,
    }));

    const delta = added.length - removed.length;
    const after = afterSource.map((row, index) => {
        const rowNumber = currentLineForRow(row, side);
        const fallback = targetStart != null ? targetStart + removed.length + index : null;
        const oldLine = rowNumber != null ? rowNumber : fallback;
        return {
            kind: "context",
            oldLine,
            newLine: oldLine != null ? oldLine + delta : null,
            content: row.content,
        };
    });

    const firstOld = before.length > 0 ? before[0].oldLine : removed.length > 0 ? removed[0].oldLine : null;
    const firstNew = before.length > 0 ? before[0].newLine : added.length > 0 ? added[0].newLine : null;
    const oldStart = firstOld != null ? firstOld : targetStart != null ? targetStart : 0;
    const newStart = firstNew != null ? firstNew : targetStart != null ? targetStart : 0;
    const oldCount = before.length + removed.length + after.length;
    const newCount = before.length + added.length + after.length;

    return {
        header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
        rows: [...before, ...removed, ...added, ...after],
    };
}

module.exports = {
    parseCommentBody,
    hunkRows,
    selectTargetRows,
    formatLineRange,
    buildContext,
    buildSuggestionDiff,
};
