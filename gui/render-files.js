// Files tab: filterable file list sidebar with per-file review statuses and inline
// comment counters, and the diff pane with its toolbar (resolved toggle, open in
// Review, wrap lines) hosting the memoized diff renderer.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").PrFile} PrFile */
/** @typedef {import("./types").ReviewThread} ReviewThread */
/** @typedef {import("./types").ReviewEntry} ReviewEntry */
/** @typedef {import("./types").CommentCounts} CommentCounts */

const ui = require("@opencode/ui");
const format = require("./format");
const fileReview = require("./file-review");
const reviewTab = require("./review-tab");
const { basename, dirname, fileStatusColor, renderErrorBlock } = require("./format-ui");

/** @type {PrFile[]} */
const EMPTY_FILES = [];
/** @type {ReviewThread[]} */
const EMPTY_THREADS = [];

/** @param {Record<string, any>} options */
function createFilesRenderer(options) {
    const state = options.state;
    const changed = options.changed;
    const notify = options.notify;
    const uiState = options.uiState;
    const editors = options.editors;
    const actions = options.actions;
    const renderDiffContent = options.renderDiffContent;
    const interaction = options.interaction;

    /** @param {CommentCounts} counts @returns {UiNode[]} */
    function renderCommentCounters(counts) {
        const children = [];
        if (counts.published > 0) {
            const unresolvedNote =
                counts.unresolved > 0
                    ? ` (${counts.unresolved} unresolved ${counts.unresolved === 1 ? "thread" : "threads"})`
                    : "";
            children.push(
                ui.row(
                    {
                        key: "published-comments",
                        gap: 2,
                        align: "center",
                        help: `${counts.published} published inline ${counts.published === 1 ? "comment" : "comments"}${unresolvedNote}`,
                    },
                    [
                        ui.icon("comment", { size: 12, color: "text-strong" }),
                        ui.text(String(counts.published), {
                            size: 10,
                            weight: "semibold",
                            color: "text-strong",
                            tabular: true,
                        }),
                    ],
                ),
            );
        }
        if (counts.staged > 0) {
            children.push(
                ui.row(
                    {
                        key: "staged-comments",
                        gap: 2,
                        align: "center",
                        opacity: 0.55,
                        help: `${counts.staged} staged inline ${counts.staged === 1 ? "comment" : "comments"}`,
                    },
                    [
                        ui.icon("comment", { size: 12, color: "text-weak" }),
                        ui.text(String(counts.staged), { size: 10, color: "text-weak", tabular: true }),
                    ],
                ),
            );
        }
        return children;
    }

    /** @param {View} view @param {PanelProps} props @param {Scope} scope @param {PrSummary} pr @param {ReviewEntry | undefined} review @returns {UiNode} */
    function renderFilesTab(view, props, scope, pr, review) {
        const files = review ? review.files : EMPTY_FILES;
        const threads = review ? review.threads : EMPTY_THREADS;
        const uiEntry = state.reviewUiFor(scope);
        const viewState = uiState.fileUi(scope);
        const loading = review ? review.loading : true;
        const loaded = review ? review.loaded : false;
        const filesError = review ? review.filesError : null;
        const threadsError = review ? review.threadsError : null;
        const mobile = props.placement === "mobile";
        const query = editors.fileFilter.Text().trim().toLowerCase();
        const filtered = query ? files.filter((file) => file.path.toLowerCase().includes(query)) : files;
        const current =
            (uiEntry.selectedPath ? files.find((file) => file.path === uiEntry.selectedPath) : null) || files[0] || null;

        const prDraftKey = state.draftKey(scope, pr.number);
        const prDrafts = state.draftsFor(prDraftKey);
        const draftCount = prDrafts.length;
        const commentCountsByPath = new Map();
        for (const file of files) {
            commentCountsByPath.set(file.path, fileReview.commentCountsForFile(file, threads, prDrafts));
        }
        const fileThreads = current
            ? threads.filter(
                  (thread) =>
                      thread.path === current.path || (current.previousPath && thread.path === current.previousPath),
              )
            : [];
        const resolvedCount = threads.filter((thread) => thread.isResolved).length;
        const reviewProgress = fileReview.fileReviewProgress(files, (path) => actions.fileStatusFor(scope, pr, path));
        const sidebarVisible = mobile ? viewState.mobileList : viewState.sidebarOpen;

        const rootChildren = [];
        if (sidebarVisible) {
            const sidebarChildren = [
                ui.row({ w: "full", pad: 8, gap: 6, align: "center" }, [
                    ui.field({
                        key: "ghr-file-filter",
                        editor: editors.fileFilter,
                        placeholder: "Filter files…",
                        icon: "search",
                        grow: 1,
                        size: "small",
                    }),
                ]),
            ];
            if (files.length > 0) {
                const complete = reviewProgress.reviewed === reviewProgress.total;
                sidebarChildren.push(
                    ui.col({ key: "ghr-file-progress", w: "full", px: 8, pb: 6, gap: 4 }, [
                        ui.row({ w: "full", gap: 6, align: "center" }, [
                            ui.text("Review progress", { size: 11, color: "text-weak" }),
                            ui.spacer(),
                            ui.text(`${reviewProgress.reviewed} / ${reviewProgress.total}`, {
                                size: 11,
                                color: "text-weak",
                                tabular: true,
                            }),
                        ]),
                        ui.progressBar({
                            key: "ghr-file-progress-bar",
                            w: "full",
                            value: reviewProgress.reviewed,
                            max: Math.max(1, reviewProgress.total),
                            tone: complete ? "success" : "accent",
                            height: 4,
                            label: `Reviewed ${reviewProgress.reviewed} of ${reviewProgress.total} files`,
                        }),
                    ]),
                );
            }
            sidebarChildren.push(ui.divider());
            if (filtered.length === 0) {
                sidebarChildren.push(
                    ui.text(
                        files.length === 0
                            ? loading
                                ? "Loading files…"
                                : "No changed files"
                            : "No files match the filter",
                        { size: 12, color: "text-weak", pad: 12 },
                    ),
                );
            } else {
                const rows = filtered.map((file) => {
                    const selected = current && current.path === file.path;
                    const counts = commentCountsByPath.get(file.path) || { published: 0, unresolved: 0, staged: 0 };
                    const status = actions.fileStatusFor(scope, pr, file.path);
                    const rowChildren = [];
                    const rowTopChildren = [
                        ui.box(
                            { w: 18, h: 18, radius: 4, fill: "surface-2", center: true },
                            [
                                ui.text(format.fileStatusLetter(file.status), {
                                    size: 10,
                                    weight: "bold",
                                    mono: true,
                                    color: fileStatusColor(file.status),
                                }),
                            ],
                        ),
                        ui.text(basename(file.path), { size: 12, weight: "medium", color: "text-strong", truncate: true, shrink: true }),
                        ui.spacer(),
                        ...renderCommentCounters(counts),
                    ];
                    rowChildren.push(ui.row({ w: "full", gap: 6, align: "center" }, rowTopChildren));
                    const dir = dirname(file.path);
                    if (dir) rowChildren.push(ui.text(dir, { size: 10, color: "text-weaker", truncate: true }));
                    const metaChildren = [];
                    if (file.previousPath) {
                        metaChildren.push(ui.text(`from ${file.previousPath}`, { size: 10, color: "text-weaker", truncate: true, shrink: true }));
                    }
                    metaChildren.push(
                        ui.row({ gap: 3 }, [
                            ui.text(`+${file.additions}`, { size: 10, color: "status-success", tabular: true }),
                            ui.text(`−${file.deletions}`, { size: 10, color: "status-danger", tabular: true }),
                        ]),
                    );
                    metaChildren.push(ui.spacer());
                    metaChildren.push(
                        ui.row(
                            {
                                key: `file-status-${file.path}`,
                                gap: 3,
                                align: "center",
                                px: 4,
                                py: 2,
                                radius: 3,
                                role: "button",
                                label: status
                                    ? `File review status: ${fileReview.fileReviewStatusLabel(status)}`
                                    : "Set file review status",
                                focusable: true,
                                hover: "surface-hover",
                                press: "surface-press",
                                help: status
                                    ? `File review status: ${fileReview.fileReviewStatusLabel(status)}`
                                    : "Set file review status",
                                onPress: view.Handler(() => {
                                    void actions.openFileStatusMenu(scope, pr, file.path, `file-status-${file.path}`);
                                }),
                            },
                            [
                                ui.icon(status ? fileReview.fileReviewStatusIcon(status) : "plus", {
                                    size: 11,
                                    color: fileReview.fileReviewStatusColor(status),
                                }),
                                ui.text(status ? fileReview.fileReviewStatusLabel(status) : "Set status", {
                                    size: 10,
                                    weight: "medium",
                                    color: fileReview.fileReviewStatusColor(status),
                                    noWrap: true,
                                }),
                            ],
                        ),
                    );
                    rowChildren.push(ui.row({ w: "full", gap: 6, align: "center", wrap: true }, metaChildren));
                    return ui.col(
                        {
                            key: `file-${file.path}`,
                            w: "full",
                            gap: 2,
                            pad: 6,
                            radius: 4,
                            role: "button",
                            label: file.path,
                            focusable: true,
                            selected,
                            hover: "surface-hover",
                            press: "surface-press",
                            onPress: view.Handler(() => actions.selectFile(scope, file.path)),
                        },
                        rowChildren,
                    );
                });
                sidebarChildren.push(ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, pad: 4, gap: 2 }, rows));
            }
            rootChildren.push(
                ui.col(
                    {
                        key: "ghr-file-sidebar",
                        w: mobile ? "full" : 256,
                        grow: mobile ? 1 : 0,
                        minH: 0,
                        fill: "bg-base",
                        border: mobile ? undefined : "border-weak",
                        borderWidth: mobile ? 0 : 1,
                    },
                    sidebarChildren,
                ),
            );
            if (!mobile) rootChildren.push(ui.divider({ vertical: true }));
        }

        const diffPaneChildren = [];
        if (!current) {
            if (filesError) {
                diffPaneChildren.push(
                    ui.col({ w: "full", grow: 1, center: true, pad: 16 }, [
                        renderErrorBlock(view, filesError, () => actions.refresh(scope)),
                    ]),
                );
            } else {
                diffPaneChildren.push(
                    ui.col({ w: "full", grow: 1, center: true, pad: 24, gap: 8 }, [
                        loading ? ui.loader({ size: 20 }) : null,
                        ui.text(loading ? "Loading files…" : "No changed files in this pull request.", {
                            size: 12,
                            color: "text-weak",
                        }),
                    ]),
                );
            }
        } else {
            const currentCounts = commentCountsByPath.get(current.path) || { published: 0, unresolved: 0, staged: 0 };
            const toolbarChildren = [];
            if (mobile) {
                toolbarChildren.push(
                    ui.iconButton({
                        key: "ghr-back-files",
                        icon: "arrow-left",
                        label: "Back to files",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => {
                            viewState.mobileList = true;
                            notify();
                        }),
                    }),
                );
            } else {
                toolbarChildren.push(
                    ui.iconButton({
                        key: "ghr-toggle-sidebar",
                        icon: viewState.sidebarOpen ? "sidebar-active" : "sidebar",
                        label: "Toggle file list",
                        help: viewState.sidebarOpen ? "Hide file list" : "Show file list",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => {
                            viewState.sidebarOpen = !viewState.sidebarOpen;
                            notify();
                        }),
                    }),
                );
            }
            toolbarChildren.push(
                ui.box({ w: 18, h: 18, radius: 4, fill: "surface-2", center: true }, [
                    ui.text(format.fileStatusLetter(current.status), {
                        size: 10,
                        weight: "bold",
                        mono: true,
                        color: fileStatusColor(current.status),
                    }),
                ]),
                ui.text(current.path, { size: 12, weight: "medium", color: "text-strong", truncate: true, shrink: true }),
            );
            if (current.previousPath) {
                toolbarChildren.push(ui.text(`← ${current.previousPath}`, { size: 11, color: "text-weak", truncate: true, shrink: true }));
            }
            toolbarChildren.push(
                ui.row({ gap: 4 }, [
                    ui.text(`+${current.additions}`, { size: 11, color: "status-success", tabular: true }),
                    ui.text(`−${current.deletions}`, { size: 11, color: "status-danger", tabular: true }),
                ]),
            );
            for (const counter of renderCommentCounters(currentCounts)) toolbarChildren.push(counter);
            toolbarChildren.push(ui.spacer());
            if (resolvedCount > 0) {
                toolbarChildren.push(
                    ui.button({
                        key: "ghr-toggle-resolved",
                        text: `Resolved (${resolvedCount})`,
                        icon: viewState.showResolved ? "eye" : "eye-slash",
                        size: "small",
                        variant: viewState.showResolved ? "neutral" : "ghost",
                        help: "Show or hide resolved threads",
                        onPress: view.Handler(() => {
                            viewState.showResolved = !viewState.showResolved;
                            notify();
                        }),
                    }),
                );
            }
            toolbarChildren.push(
                ui.button({
                    key: "ghr-open-in-review",
                    text: reviewTab.REVIEW_TAB_LABEL,
                    icon: "review",
                    size: "small",
                    variant: "ghost",
                    help: reviewTab.REVIEW_TAB_HELP,
                    disabled: current.status === "removed",
                    onPress: view.Handler(() => actions.openInReview(props.sessionId, current)),
                }),
            );
            toolbarChildren.push(ui.spacer());
            toolbarChildren.push(
                ui.row({ key: "ghr-wrap-toggle", gap: 6, align: "center" }, [
                    ui.text("Wrap lines", { size: 11, color: "text-weak", noWrap: true }),
                    ui.switch({
                        key: "ghr-toggle-wrap",
                        checked: viewState.wrapLines,
                        label: "Wrap lines",
                        help: viewState.wrapLines ? "Disable line wrapping" : "Wrap long diff lines at the pane width",
                        onChange: view.Handler((event) => {
                            viewState.wrapLines = Boolean(event.checked);
                            notify();
                        }),
                    }),
                ]),
            );
            diffPaneChildren.push(
                ui.row({ w: "full", gap: 6, align: "center", wrap: true, px: 8, py: 6 }, toolbarChildren),
                ui.divider(),
            );
            if (threadsError) {
                diffPaneChildren.push(
                    ui.row(
                        {
                            key: "ghr-thread-error",
                            w: "full",
                            justify: "between",
                            align: "center",
                            gap: 8,
                            px: 12,
                            py: 6,
                            fill: "status-warning-bg",
                        },
                        [
                            ui.text(`Review threads could not be loaded: ${format.formatPrError(threadsError)}`, {
                                size: 12,
                                color: "text-strong",
                                wrap: true,
                                grow: 1,
                            }),
                            ui.button({
                                text: "Retry",
                                size: "small",
                                variant: "ghost",
                                onPress: view.Handler(() => actions.refresh(scope)),
                            }),
                        ],
                    ),
                );
            }
            const diffPaneWidth = Math.max(0, props.width - (!mobile && sidebarVisible ? 257 : 0));
            const diffVersion = `${scope.serverId}:${scope.directory}:${current.path}:${current.patch}:${changed.Version()}:${prDraftKey}:${draftCount}:${viewState.showResolved}:${Math.round(diffPaneWidth)}:${viewState.wrapLines ? 1 : 0}:${interaction.selectionVersionFor(scope, current.path)}${editors.dynamicEditorVersions()}`;
            diffPaneChildren.push(
                view.Memo(`ghr-diff-${scope.serverId}-${scope.directory}-${current.path}`, diffVersion, () =>
                    renderDiffContent(
                        view,
                        scope,
                        props.sessionId,
                        pr,
                        current,
                        fileThreads,
                        prDraftKey,
                        viewState.showResolved,
                        diffPaneWidth,
                        viewState.wrapLines,
                    ),
                ),
            );
        }

        rootChildren.push(
            ui.col(
                {
                    key: "ghr-diff-pane",
                    grow: 1,
                    minH: 0,
                    minW: 0,
                    fill: "bg-base",
                },
                diffPaneChildren,
            ),
        );

        return ui.row({ key: "ghr-files", w: "full", grow: 1, minH: 0, minW: 0 }, rootChildren);
    }

    return { renderFilesTab };
}

module.exports = { createFilesRenderer };
