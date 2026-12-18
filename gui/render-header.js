// PR panel header: number, state, review decision badge, author/branch/size meta,
// labels, reviewers, checks pill, and the ask-agent / submit-review actions.

const ui = require("@opencode/ui");
const format = require("./format");
const { pill, reviewIcon, reviewerIcon, reviewerColor, checkTone, prStateColor } = require("./format-ui");

function createHeaderRenderer(options) {
    const state = options.state;
    const refresh = options.refresh;
    const System = options.System;

    function renderHeader(view, scope, pr, entry, review, actions) {
        const checks = format.summarizeChecks(pr.checks);
        const decision = format.reviewDecisionLabel(pr.reviewDecision);
        const loading = Boolean(entry && entry.loading) || Boolean(review && review.loading);
        let decisionBadge = null;
        if (decision) {
            const color =
                pr.reviewDecision === "APPROVED"
                    ? "status-success"
                    : pr.reviewDecision === "CHANGES_REQUESTED"
                      ? "status-danger"
                      : "status-warning";
            const fill =
                pr.reviewDecision === "APPROVED"
                    ? "status-success-bg"
                    : pr.reviewDecision === "CHANGES_REQUESTED"
                      ? "status-danger-bg"
                      : "status-warning-bg";
            decisionBadge = ui.row(
                {
                    key: "pr-review-decision-badge",
                    gap: 4,
                    align: "center",
                    px: 8,
                    py: 2,
                    radius: 999,
                    fill,
                    border: color,
                    borderWidth: 1,
                },
                [
                    ui.icon(reviewIcon(pr.reviewDecision), { size: 12, color }),
                    ui.text(decision, { size: 11, weight: "medium", color, noWrap: true }),
                ],
            );
        }
        const topChildren = [
            ui.icon("github", { size: 16, color: "icon-weak" }),
            ui.text(`#${pr.number}`, { size: 13, weight: "semibold", color: "text-weak", tabular: true }),
            ui.box({ key: "pr-state-badge", px: 8, py: 1, radius: 999, fill: "surface-2" }, [
                ui.text(format.prStateLabel(pr), {
                    size: 11,
                    weight: "medium",
                    color: prStateColor(pr),
                    noWrap: true,
                }),
            ]),
        ];
        if (decisionBadge) topChildren.push(decisionBadge);
        if (pr.mergeable === "CONFLICTING") topChildren.push(pill("Conflicts", "danger"));
        topChildren.push(ui.spacer());
        if (loading) topChildren.push(ui.loader({ size: 14 }));
        topChildren.push(
            ui.iconButton({
                key: "pr-refresh",
                icon: "refresh",
                label: "Refresh pull request",
                help: "Refresh pull request",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => refresh(scope)),
            }),
        );
        topChildren.push(
            ui.iconButton({
                key: "pr-open-github",
                icon: "arrow-up-right",
                label: "Open pull request on GitHub",
                help: "Open on GitHub",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => System.OpenExternal(pr.url)),
            }),
        );
        const top = ui.row({ w: "full", gap: 6, align: "center", minH: 26 }, topChildren);

        const metaChildren = [
            ui.row({ gap: 4, align: "center" }, [
                ui.text(`@${pr.author ? pr.author.login : "ghost"}`, { size: 12, color: "text-weak" }),
            ]),
            ui.row({ gap: 4, align: "center" }, [
                ui.icon("branch", { size: 14, color: "icon-weak" }),
                ui.text(`${pr.headRefName} → ${pr.baseRefName}`, {
                    size: 12,
                    color: "text-weak",
                    wrap: true,
                    help: "head → base",
                }),
            ]),
        ];
        if (pr.isCrossRepository) metaChildren.push(pill("fork", undefined));
        metaChildren.push(
            ui.row({ gap: 4, align: "center" }, [
                ui.text(`+${pr.additions}`, { size: 12, color: "status-success", tabular: true }),
                ui.text(`−${pr.deletions}`, { size: 12, color: "status-danger", tabular: true }),
            ]),
        );
        metaChildren.push(ui.text(`${pr.changedFiles} ${pr.changedFiles === 1 ? "file" : "files"}`, { size: 12, color: "text-weak" }));
        metaChildren.push(ui.text(`${pr.commits.length} ${pr.commits.length === 1 ? "commit" : "commits"}`, { size: 12, color: "text-weak" }));
        const meta = ui.row({ w: "full", gap: 10, align: "center", wrap: true }, metaChildren);

        const title = ui.text(pr.title, {
            size: 14,
            weight: "bold",
            color: "text-strong",
            wrap: true,
            selectable: true,
        });

        const labelChildren = [];
        for (const label of pr.labels) labelChildren.push(pill(label, undefined));
        const labelsRow = labelChildren.length > 0 ? ui.row({ w: "full", gap: 6, align: "center", wrap: true }, labelChildren) : null;

        const children = [top, title, meta];
        if (labelsRow) children.push(labelsRow);
        if (pr.reviewers.length > 0) {
            const reviewerChildren = [ui.text("Reviewers:", { size: 12, color: "text-weak" })];
            for (const reviewer of pr.reviewers) {
                reviewerChildren.push(
                    ui.row({ gap: 3, align: "center" }, [
                        ui.icon(reviewerIcon(reviewer.state), { size: 13, color: reviewerColor(reviewer.state) }),
                        ui.text(format.reviewerLabel(reviewer), { size: 11.5, color: "text-base" }),
                        ui.text(`· ${format.reviewerStateLabel(reviewer)}`, { size: 11.5, color: "text-weak" }),
                    ]),
                );
            }
            children.push(ui.row({ w: "full", gap: 8, wrap: true, align: "center" }, reviewerChildren));
        }
        const submitLabel =
            actions.draftCount > 0
                ? `Submit review (${actions.draftCount} draft${actions.draftCount === 1 ? "" : "s"})`
                : "Submit review";
        const submitInk = ui.hex("#ffffff");
        const actionChildren = [];
        if (pr.checks.length > 0) {
            const tone = checkTone(checks.tone === "failure" ? "failure" : checks.tone === "pending" ? "pending" : checks.tone === "success" ? "success" : "neutral");
            actionChildren.push(
                ui.pill({
                    key: "pr-checks-pill",
                    text: checks.label,
                    icon: format.checkIcon(
                        checks.tone === "success"
                            ? "success"
                            : checks.tone === "failure"
                              ? "failure"
                              : checks.tone === "pending"
                                ? "pending"
                                : "neutral",
                    ),
                    tone,
                    onPress: view.Handler(() => state.setActiveReviewTab(scope, "checks")),
                }),
            );
        }
        actionChildren.push(ui.spacer());
        actionChildren.push(
            ui.button({
                key: "pr-ask-agent",
                text: "Ask agent to review",
                icon: "prompt",
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => actions.onAskAgent()),
            }),
            ui.row(
                {
                    key: "pr-submit-review",
                    role: "button",
                    label: submitLabel,
                    focusable: true,
                    cursor: "pointer",
                    gap: 6,
                    align: "center",
                    h: 24,
                    px: 10,
                    radius: 6,
                    fill: ui.hex("#238636"),
                    hover: ui.hex("#2ea043"),
                    press: ui.hex("#1f883d"),
                    border: ui.hex("#ffffff26"),
                    borderWidth: 1,
                    help: "Open the review dialog",
                    onPress: view.Handler(actions.onOpenReview),
                },
                [ui.icon("review", { size: 14, color: submitInk }), ui.text(submitLabel, { size: 12, weight: "medium", color: submitInk, noWrap: true })],
            ),
        );
        children.push(ui.row({ w: "full", gap: 6, wrap: true }, actionChildren));
        const header = ui.col(
            {
                key: "ghr-header",
                w: "full",
                gap: 6,
                px: 12,
                pt: 10,
                pb: 8,
                fill: "bg-base",
            },
            children,
        );
        const result = [header, ui.divider({ key: "ghr-header-divider" })];
        if (entry && entry.error && entry.pr) {
            result.push(
                ui.row(
                    {
                        key: "ghr-refresh-banner",
                        w: "full",
                        justify: "between",
                        align: "center",
                        gap: 8,
                        px: 12,
                        py: 6,
                        fill: "status-warning-bg",
                    },
                    [
                        ui.text(`Refresh failed, showing the last loaded data: ${format.formatPrError(entry.error)}`, {
                            size: 12,
                            color: "text-strong",
                            wrap: true,
                            grow: 1,
                        }),
                        ui.button({
                            text: "Retry",
                            size: "small",
                            variant: "ghost",
                            onPress: view.Handler(() => refresh(scope)),
                        }),
                    ],
                ),
            );
        }
        return result;
    }

    return { renderHeader };
}

module.exports = { createHeaderRenderer };
