// Line selection state for inline review comments: the click-drag state machine started
// from the hover `+` gutter button, the pending selection, and the flag that swallows
// the click that follows a finished drag. Line numbers and the marker column never start
// a drag; only the `+` button does.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").PrFile} PrFile */
/** @typedef {import("./types").DiffRow} DiffRow */
/** @typedef {import("./types").LineSelection} LineSelection */
/** @typedef {import("./types").LineDrag} LineDrag */

const { commentRangeForRows } = require("./diff");

// Diff rows are 24px tall because of the 24x24 add-comment button.
const DIFF_ROW_HEIGHT = 24;

/** @param {{ state: { scopeKey(scope: Scope): string }, notify: () => void }} options */
function createInteraction(options) {
    const state = options.state;
    const notify = options.notify;

    /** @type {LineSelection | null} */
    let lineSelection = null;
    /** @type {LineDrag | null} */
    let lineDrag = null;
    let suppressPlusClick = false;

    /** @param {Scope} scope @param {string} filePath @returns {LineSelection | null} */
    function selectionForFile(scope, filePath) {
        if (!lineSelection) return null;
        if (lineSelection.scopeKey !== state.scopeKey(scope)) return null;
        if (lineSelection.filePath !== filePath) return null;
        return lineSelection;
    }

    /** @param {Scope} scope @param {string} filePath @returns {string} */
    function selectionVersionFor(scope, filePath) {
        const selection = selectionForFile(scope, filePath);
        if (!selection) return "-";
        const startLine = selection.startLine == null ? "" : selection.startLine;
        return `${selection.side}:${startLine}:${selection.line}:${selection.dragging ? 1 : 0}`;
    }

    /** @param {LineDrag} drag @param {number} targetIndex @returns {LineSelection | null} */
    function buildLineSelection(drag, targetIndex) {
        const clamped = Math.max(drag.hunkStart, Math.min(drag.hunkEnd, targetIndex));
        const range = commentRangeForRows(drag.rows, drag.anchorIndex, clamped, drag.side);
        if (!range) return null;
        return {
            scopeKey: drag.scopeKey,
            filePath: drag.filePath,
            side: drag.side,
            startLine: range.startLine,
            line: range.line,
            anchorIndex: drag.anchorIndex,
            targetIndex: clamped,
            dragging: true,
        };
    }

    /**
     * @param {Scope} scope
     * @param {PrFile} file
     * @param {"LEFT" | "RIGHT"} side
     * @param {number} index
     * @param {DiffRow[]} rows
     * @param {number} hunkStart
     * @param {number} hunkEnd
     */
    function beginLineDrag(scope, file, side, index, rows, hunkStart, hunkEnd) {
        const drag = {
            scopeKey: state.scopeKey(scope),
            filePath: file.path,
            side,
            anchorIndex: index,
            targetIndex: index,
            rows,
            hunkStart,
            hunkEnd,
            usedHover: false,
            moved: false,
        };
        lineDrag = drag;
        lineSelection = buildLineSelection(drag, index);
        // Deliberately quiet on pointer down so the host keeps the drag target stable.
    }

    /** @param {LineDrag} drag @param {number} targetIndex @param {boolean} fromHover */
    function updateLineDragTarget(drag, targetIndex, fromHover) {
        if (!drag || lineDrag !== drag) return;
        if (fromHover) drag.usedHover = true;
        const clamped = Math.max(drag.hunkStart, Math.min(drag.hunkEnd, targetIndex));
        const moved = clamped !== drag.anchorIndex;
        if (clamped === drag.targetIndex && moved === drag.moved) return;
        drag.targetIndex = clamped;
        drag.moved = moved;
        const next = buildLineSelection(drag, clamped);
        if (!next) return;
        lineSelection = next;
        notify();
    }

    /**
     * @param {Scope} scope
     * @param {PrFile} file
     * @param {"LEFT" | "RIGHT"} side
     * @param {number} index
     * @param {DiffRow[]} rows
     * @param {number} hunkStart
     * @param {number} hunkEnd
     * @param {UiEvent} event
     */
    function handleLineDrag(scope, file, side, index, rows, hunkStart, hunkEnd, event) {
        const scopeKey = state.scopeKey(scope);
        if (event.phase === "down") {
            beginLineDrag(scope, file, side, index, rows, hunkStart, hunkEnd);
            return;
        }
        const drag = lineDrag;
        if (!drag || drag.scopeKey !== scopeKey || drag.filePath !== file.path || drag.side !== side) return;
        if (event.phase === "move") {
            if (drag.usedHover) return;
            const deltaRows = Math.round((typeof event.dy === "number" ? event.dy : 0) / DIFF_ROW_HEIGHT);
            updateLineDragTarget(drag, drag.anchorIndex + deltaRows, false);
            return;
        }
        if (event.phase !== "up") return;
        lineDrag = null;
        if (event.cancelled || !drag.moved) {
            lineSelection = null;
        } else {
            const next = buildLineSelection(drag, drag.targetIndex);
            lineSelection = next ? { ...next, dragging: false } : null;
            suppressPlusClick = true;
            task.defer(() => {
                suppressPlusClick = false;
            });
        }
        notify();
    }

    /** @param {Scope} scope @param {string} filePath @param {number} index */
    function handleRowHover(scope, filePath, index) {
        const drag = lineDrag;
        if (!drag) return;
        if (drag.scopeKey !== state.scopeKey(scope) || drag.filePath !== filePath) return;
        updateLineDragTarget(drag, index, true);
    }

    /** Drops the selection and any active drag without notifying. */
    function clearSelection() {
        lineSelection = null;
        lineDrag = null;
    }

    /** Cancel button: drops the selection and re-renders. */
    function cancelSelection() {
        lineSelection = null;
        notify();
    }

    /** True when the follow-up click after a drag must be swallowed. */
    function plusClickBlocked() {
        return Boolean(suppressPlusClick || (lineDrag && lineDrag.moved));
    }

    /** @param {string} scopeKey @param {Set<string>} paths */
    function pruneSelection(scopeKey, paths) {
        if (lineSelection && lineSelection.scopeKey === scopeKey && !paths.has(lineSelection.filePath)) {
            lineSelection = null;
            lineDrag = null;
        }
    }

    return {
        selectionForFile,
        selectionVersionFor,
        handleLineDrag,
        handleRowHover,
        clearSelection,
        cancelSelection,
        plusClickBlocked,
        pruneSelection,
    };
}

module.exports = { createInteraction, DIFF_ROW_HEIGHT };
