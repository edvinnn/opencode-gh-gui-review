// Agent prompt builders shared by the panel and thread cards.

/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").ReviewThread} ReviewThread */

const { summarizeChecks } = require("./format");

/** @param {PrSummary} pr @returns {string} */
function branchText(pr) {
    const cross = pr.isCrossRepository ? " (from a fork)" : "";
    return `${pr.headRefName} → ${pr.baseRefName}${cross}`;
}

/** @param {PrSummary} pr @param {number} [unresolvedThreads] @returns {string[]} */
function prFacts(pr, unresolvedThreads) {
    const checks = summarizeChecks(pr.checks);
    const lines = [
        `Repository: ${pr.owner}/${pr.repo} (${pr.url})`,
        `Branch: ${branchText(pr)}`,
        `State: ${pr.isDraft ? "draft " : ""}${pr.state}`,
        `Size: ${pr.changedFiles} files, +${pr.additions} −${pr.deletions}, ${pr.commits.length} commits`,
    ];
    if (pr.checks.length > 0) lines.push(`Checks: ${checks.label}`);
    if (unresolvedThreads !== undefined) lines.push(`Review threads: ${unresolvedThreads} unresolved`);
    return lines;
}

/** @param {PrSummary} pr @returns {string} */
function ghHint(pr) {
    const repo = `${pr.owner}/${pr.repo}`;
    return [
        "Use the GitHub CLI (`gh`) in this repository to inspect the pull request itself rather than relying only on this summary.",
        `Useful commands: \`gh pr view ${pr.number} --repo ${repo} --json title,body,files,commits,statusCheckRollup\`, \`gh pr diff ${pr.number} --repo ${repo}\`, and \`gh api repos/${repo}/pulls/${pr.number}/files\` / review comments as needed.`,
    ].join(" ");
}

/** @param {PrSummary} pr @param {number} [unresolvedThreads] @returns {string} */
function buildReviewPrompt(pr, unresolvedThreads) {
    return [
        `Please review pull request #${pr.number}: "${pr.title}".`,
        ...prFacts(pr, unresolvedThreads),
        "",
        ghHint(pr),
        "Review the PR changes for correctness, regressions, security issues, and missing tests. Report concrete findings with file paths and line numbers. Do not modify files yet.",
    ].join("\n");
}

/** @param {string} text @param {number} [limit] @returns {string} */
function truncate(text, limit = 2000) {
    const trimmed = text.trim();
    if (trimmed.length <= limit) return trimmed;
    return `${trimmed.slice(0, limit)}\n… (truncated)`;
}

/** @param {PrSummary} pr @param {ReviewThread} thread @returns {string} */
function buildThreadPrompt(pr, thread) {
    const side = thread.side ? ` (${thread.side} side)` : "";
    const location = `${thread.path}:${thread.line ?? thread.originalLine ?? "?"}${side}`;
    const lines = [
        `Address this review thread on pull request #${pr.number}: "${pr.title}".`,
        ...prFacts(pr),
        `Thread location: ${location}`,
        "",
        "Thread:",
        ...thread.comments.map((comment) => {
            const author = comment.author && comment.author.login ? comment.author.login : "ghost";
            return `@${author}: ${truncate(comment.body)}`;
        }),
        "",
        ghHint(pr),
        "Use the thread and the PR context to make the requested change in this workspace. If the comment is already addressed or does not apply, explain why instead. Run relevant checks or tests afterwards.",
    ];
    return lines.join("\n");
}

module.exports = { buildReviewPrompt, buildThreadPrompt };
