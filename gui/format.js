// Formatting helpers shared by the GUI plugin.

/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").PrError} PrError */
/** @typedef {import("./types").Reviewer} Reviewer */
/** @typedef {import("./types").Check} Check */

/** @param {unknown} sha @returns {string} */
function shortSha(sha) {
    return String(sha || "").slice(0, 7);
}

/** @param {number | null | undefined} startLine @param {number | null | undefined} line @returns {string} */
function formatLineRange(startLine, line) {
    if (startLine != null && line != null && startLine !== line) return `${startLine}–${line}`;
    return line == null ? "" : String(line);
}

/** @param {string} path @param {number | null | undefined} startLine @param {number | null | undefined} line @param {string | null | undefined} [side] @returns {string} */
function formatCommentLocation(path, startLine, line, side) {
    const where = `${path}:${formatLineRange(startLine, line)}`;
    if (!side) return where;
    return `${where} · ${side === "LEFT" ? "old" : "new"} side`;
}

/** @param {string | null | undefined} status @returns {string} */
function fileStatusLetter(status) {
    switch (status) {
        case "added":
            return "A";
        case "removed":
            return "D";
        case "renamed":
            return "R";
        case "copied":
            return "C";
        case "modified":
        case "changed":
            return "M";
        case "unchanged":
            return "U";
        default:
            return "?";
    }
}

/** @param {string | null | undefined} status @returns {string} */
function fileStatusClass(status) {
    switch (status) {
        case "added":
            return "added";
        case "removed":
            return "removed";
        case "renamed":
        case "copied":
            return "renamed";
        default:
            return "modified";
    }
}

/** @param {Check[] | null | undefined} checks */
function summarizeChecks(checks) {
    let passing = 0;
    let failing = 0;
    let pending = 0;
    let neutral = 0;
    for (const check of checks || []) {
        if (check.state === "success") passing++;
        else if (check.state === "failure") failing++;
        else if (check.state === "pending") pending++;
        else neutral++;
    }
    const total = (checks || []).length;
    const tone = total === 0 ? "none" : failing > 0 ? "failure" : pending > 0 ? "pending" : passing > 0 ? "success" : "none";
    const parts = [];
    if (failing) parts.push(`${failing} failing`);
    if (pending) parts.push(`${pending} pending`);
    if (passing) parts.push(`${passing} passing`);
    if (neutral) parts.push(`${neutral} other`);
    return { passing, failing, pending, neutral, total, tone, label: total === 0 ? "No checks" : parts.join(" · ") };
}

/** @param {string | null | undefined} state @returns {IconName} */
function checkIcon(state) {
    switch (state) {
        case "success":
            return "circle-check";
        case "failure":
            return "circle-x";
        case "pending":
            return "clock";
        case "neutral":
        case "skipped":
            return "minus";
        case "cancelled":
            return "x";
        default:
            return "circle-exclamation";
    }
}

/** @param {Reviewer} reviewer @returns {string} */
function reviewerLabel(reviewer) {
    return reviewer.kind === "team" ? `${reviewer.name} (team)` : reviewer.name;
}

/** @param {Reviewer} reviewer @returns {string} */
function reviewerStateLabel(reviewer) {
    switch (reviewer.state) {
        case "approved":
            return "approved";
        case "changes_requested":
            return "changes requested";
        case "commented":
            return "commented";
        case "dismissed":
            return "dismissed";
        case "requested":
            return "requested";
        default:
            return "";
    }
}

/** @param {string | null | undefined} decision @returns {string | null} */
function reviewDecisionLabel(decision) {
    switch (decision) {
        case "APPROVED":
            return "Approved";
        case "CHANGES_REQUESTED":
            return "Changes requested";
        case "REVIEW_REQUIRED":
            return "Review required";
        default:
            return null;
    }
}

/** @param {PrSummary} pr @returns {string} */
function prStateLabel(pr) {
    if (pr.isDraft) return "Draft";
    if (pr.state === "open") return "Open";
    if (pr.state === "merged") return "Merged";
    return "Closed";
}

/** @param {PrSummary} pr @returns {string} */
function prStateClass(pr) {
    if (pr.isDraft) return "draft";
    return pr.state;
}

/** @param {PrError | null | undefined} error @returns {string} */
function formatPrError(error) {
    if (!error) return "Something went wrong.";
    return error.hint ? `${error.message} ${error.hint}` : error.message;
}

/** @param {unknown} name @returns {string} */
function initials(name) {
    const trimmed = String(name || "").trim();
    if (!trimmed) return "?";
    const parts = trimmed.split(/[\s_-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return trimmed.slice(0, 2).toUpperCase();
}

module.exports = {
    shortSha,
    formatLineRange,
    formatCommentLocation,
    fileStatusLetter,
    fileStatusClass,
    summarizeChecks,
    checkIcon,
    reviewerLabel,
    reviewerStateLabel,
    reviewDecisionLabel,
    prStateLabel,
    prStateClass,
    formatPrError,
    initials,
};
