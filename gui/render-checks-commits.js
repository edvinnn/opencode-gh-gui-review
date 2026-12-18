// Checks and commits tabs: check runs with links to details, and the PR commit list.

/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").Commit} Commit */
/** @typedef {import("./types").TimeFormatter} TimeFormatter */

const ui = require("@opencode/ui");
const format = require("./format");
const { checkColor } = require("./format-ui");

/** @param {{ times: TimeFormatter, System: { OpenExternal(url: string): void } }} options */
function createChecksRenderer(options) {
    const times = options.times;
    const System = options.System;

    /** @param {View} view @param {PrSummary} pr @returns {UiNode} */
    function renderChecksTab(view, pr) {
        const summary = format.summarizeChecks(pr.checks);
        if (pr.checks.length === 0) {
            return ui.col({ w: "full", grow: 1, center: true, pad: 24, gap: 8 }, [
                ui.icon("shield", { size: 28, color: "icon-weak" }),
                ui.text("No checks reported for this pull request.", { size: 12, color: "text-weak" }),
            ]);
        }
        const children = [
            ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
                ui.icon(
                    format.checkIcon(
                        summary.tone === "success"
                            ? "success"
                            : summary.tone === "failure"
                              ? "failure"
                              : summary.tone === "pending"
                                ? "pending"
                                : "neutral",
                    ),
                    {
                        size: 18,
                        color: summary.tone === "success" ? "status-success" : summary.tone === "failure" ? "status-danger" : summary.tone === "pending" ? "status-warning" : "text-weak",
                    },
                ),
                ui.text(summary.label, { size: 13, weight: "medium", color: "text-strong" }),
                ui.text(`on ${pr.headRefName}`, { size: 12, color: "text-weak", truncate: true, shrink: true }),
            ]),
        ];
        for (const check of pr.checks) {
            const clickable = Boolean(check.url);
            const detail = [check.workflow, check.description].filter(Boolean).join(" · ");
            const rowChildren = [
                ui.icon(format.checkIcon(check.state), { size: 14, color: checkColor(check.state) }),
                ui.col({ grow: 1, minW: 0, gap: 2 }, [
                    ui.text(check.name, { size: 12, weight: "medium", color: "text-strong", truncate: true }),
                    detail ? ui.text(detail, { size: 11, color: "text-weak", truncate: true }) : null,
                ]),
            ];
            if (clickable) rowChildren.push(ui.icon("arrow-up-right", { size: 14, color: "icon-weak" }));
            /** @type {UiBoxProps} */
            const props = {
                key: `check-${check.name}-${check.url || ""}`,
                w: "full",
                gap: 8,
                align: "center",
                pad: 8,
                radius: 4,
                fill: "surface-1",
                border: "border-weak",
                borderWidth: 1,
                focusable: clickable,
                disabled: !clickable,
                help: check.url || undefined,
                hover: clickable ? "surface-hover" : undefined,
                onPress: clickable
                    ? view.Handler(() => {
                          if (check.url) System.OpenExternal(check.url);
                      })
                    : undefined,
            };
            children.push(ui.row(props, rowChildren));
        }
        return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, pad: 12, gap: 8 }, children);
    }

    /** @param {View} view @param {PrSummary} pr @returns {UiNode} */
    function renderCommitsTab(view, pr) {
        if (pr.commits.length === 0) {
            return ui.col({ w: "full", grow: 1, center: true, pad: 24, gap: 8 }, [
                ui.icon("github", { size: 28, color: "icon-weak" }),
                ui.text("No commits reported for this pull request.", { size: 12, color: "text-weak" }),
            ]);
        }
        const rows = pr.commits.map((commit) => {
            const clickable = Boolean(commit.url);
            const bodyLine = commit.body && commit.body.trim() ? commit.body.trim().split("\n")[0] : "";
            return ui.row(
                {
                    key: `commit-${commit.oid}`,
                    w: "full",
                    gap: 10,
                    align: "start",
                    pad: 8,
                    radius: 4,
                    fill: "surface-1",
                    border: "border-weak",
                    borderWidth: 1,
                    role: "button",
                    label: `Commit ${format.shortSha(commit.oid)} ${commit.headline || ""}`,
                    focusable: clickable,
                    disabled: !clickable,
                    help: commit.url || undefined,
                    hover: clickable ? "surface-hover" : undefined,
                    onPress: clickable
                        ? view.Handler(() => {
                              if (commit.url) System.OpenExternal(commit.url);
                          })
                        : undefined,
                },
                [
                    ui.text(format.shortSha(commit.oid), { size: 11, mono: true, color: "text-weak", tabular: true, w: 56 }),
                    ui.col({ grow: 1, minW: 0, gap: 2 }, [
                        ui.text(commit.headline || "(no message)", { size: 12, weight: "medium", color: "text-strong", wrap: true }),
                        bodyLine ? ui.text(bodyLine, { size: 11, color: "text-weak", truncate: true }) : null,
                        ui.row({ gap: 6, align: "center", wrap: true }, [
                            ui.text(`@${commit.author}`, { size: 11, color: "text-weaker" }),
                            ui.text(times.relativeTime(commit.date), {
                                size: 11,
                                color: "text-weaker",
                                help: times.absoluteTime(commit.date),
                            }),
                        ]),
                    ]),
                    clickable ? ui.icon("arrow-up-right", { size: 14, color: "icon-weak" }) : null,
                ],
            );
        });
        return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, pad: 12, gap: 6 }, rows);
    }

    return { renderChecksTab, renderCommitsTab };
}

module.exports = { createChecksRenderer };
