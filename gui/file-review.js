// Per-file review statuses and inline comment counts.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").PrFile} PrFile */
/** @typedef {import("./types").ReviewThread} ReviewThread */
/** @typedef {import("./types").Draft} Draft */
/** @typedef {import("./types").FileReviewMap} FileReviewMap */
/** @typedef {import("./types").FileReviewProgress} FileReviewProgress */
/** @typedef {import("./types").CommentCounts} CommentCounts */

const FILE_REVIEW_STATUS_OPTIONS = [
    { value: "approved", label: "Approved" },
    { value: "viewed", label: "Viewed" },
    { value: "needs_more_attention", label: "Needs more attention" },
];

const FILE_REVIEW_STATUSES = FILE_REVIEW_STATUS_OPTIONS.map((option) => option.value);
const REVIEWED_STATUSES = ["approved", "viewed"];

/** @param {string | null | undefined} value @returns {string | null} */
function normalizeFileReviewStatus(value) {
    return value != null && FILE_REVIEW_STATUSES.includes(value) ? value : null;
}

/** @param {string | null | undefined} status @returns {string} */
function fileReviewStatusLabel(status) {
    const match = FILE_REVIEW_STATUS_OPTIONS.find((option) => option.value === status);
    return match ? match.label : "Set status";
}

/** @param {string | null | undefined} status @returns {IconName} */
function fileReviewStatusIcon(status) {
    switch (status) {
        case "approved":
            return "circle-check";
        case "viewed":
            return "eye";
        case "needs_more_attention":
            return "circle-exclamation";
        default:
            return "circle-check";
    }
}

/** @param {string | null | undefined} status @returns {UiBadgeProps["variant"]} */
function fileReviewStatusTone(status) {
    switch (status) {
        case "approved":
            return "success";
        case "viewed":
            return "accent";
        case "needs_more_attention":
            return "warning";
        default:
            return undefined;
    }
}

/** @param {string | null | undefined} status @returns {SemanticToken} */
function fileReviewStatusColor(status) {
    switch (status) {
        case "approved":
            return "status-success";
        case "viewed":
            return "status-info";
        case "needs_more_attention":
            return "status-warning";
        default:
            return "text-weak";
    }
}

/** @param {Scope} scope @param {PrSummary} pr @returns {string} */
function fileReviewKey(scope, pr) {
    return `${scope.serverId}\n${scope.directory}\n${pr.number}\n${pr.headSha}`;
}

/** @param {Scope} scope @param {PrSummary} pr @returns {string} */
function fileReviewPrefix(scope, pr) {
    return `${scope.serverId}\n${scope.directory}\n${pr.number}\n`;
}

/** @param {FileReviewMap | null | undefined} map @param {string} key @param {string} path @returns {string | null} */
function fileReviewStatusFromMap(map, key, path) {
    if (!map || typeof map !== "object") return null;
    const entries = map[key];
    if (!entries || typeof entries !== "object") return null;
    return normalizeFileReviewStatus(entries[path]);
}

/** @param {FileReviewMap | null | undefined} map @param {string} key @param {string} path @param {string | null | undefined} status @returns {FileReviewMap} */
function updateFileReviewMap(map, key, path, status) {
    const current = map && typeof map === "object" ? map : {};
    const entries = { ...(current[key] || {}) };
    if (status == null) {
        delete entries[path];
    } else {
        const normalized = normalizeFileReviewStatus(status);
        if (!normalized) return current;
        entries[path] = normalized;
    }
    const next = { ...current };
    if (Object.keys(entries).length === 0) delete next[key];
    else next[key] = entries;
    return next;
}

/** @param {FileReviewMap | null | undefined} map @param {Scope} scope @param {PrSummary} pr @returns {FileReviewMap} */
function dropOtherFileReviewHeads(map, scope, pr) {
    const current = map && typeof map === "object" ? map : {};
    const key = fileReviewKey(scope, pr);
    const prefix = fileReviewPrefix(scope, pr);
    /** @type {FileReviewMap} */
    const next = {};
    for (const [entryKey, value] of Object.entries(current)) {
        if (entryKey === key || !entryKey.startsWith(prefix)) next[entryKey] = value;
    }
    return next;
}

/** @param {PrFile} file @param {string} path @returns {boolean} */
function fileMatchesPath(file, path) {
    return file.path === path || (Boolean(file.previousPath) && file.previousPath === path);
}

/** @param {PrFile[] | null | undefined} files @param {((path: string) => string | null | undefined) | null | undefined} statusForPath @returns {FileReviewProgress} */
function fileReviewProgress(files, statusForPath) {
    const list = Array.isArray(files) ? files : [];
    let reviewed = 0;
    for (const file of list) {
        const status = typeof statusForPath === "function" ? statusForPath(file.path) : null;
        if (status != null && REVIEWED_STATUSES.includes(status)) reviewed++;
    }
    return { reviewed, total: list.length };
}

/** @param {PrFile} file @param {ReviewThread[] | null | undefined} threads @param {Draft[] | null | undefined} drafts @returns {CommentCounts} */
function commentCountsForFile(file, threads, drafts) {
    let published = 0;
    let unresolved = 0;
    for (const thread of threads || []) {
        if (!fileMatchesPath(file, thread.path)) continue;
        if (thread.comments && thread.comments.length) published += thread.comments.length;
        if (!thread.isResolved) unresolved++;
    }
    let staged = 0;
    for (const draft of drafts || []) {
        if (fileMatchesPath(file, draft.path)) staged++;
    }
    return { published, unresolved, staged };
}

module.exports = {
    FILE_REVIEW_STATUS_OPTIONS,
    FILE_REVIEW_STATUSES,
    normalizeFileReviewStatus,
    fileReviewStatusLabel,
    fileReviewStatusIcon,
    fileReviewStatusTone,
    fileReviewStatusColor,
    fileReviewKey,
    fileReviewPrefix,
    fileReviewStatusFromMap,
    updateFileReviewMap,
    dropOtherFileReviewHeads,
    fileReviewProgress,
    commentCountsForFile,
};
