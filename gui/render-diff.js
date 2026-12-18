// Diff renderer: hunk/row grid with hover `+` inline comment anchors (the only drag
// source for multi-line selection), the pending line-selection card, and the attached
// thread, draft and inline editor cards.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").PrFile} PrFile */
/** @typedef {import("./types").ReviewThread} ReviewThread */
/** @typedef {import("./types").Draft} Draft */
/** @typedef {import("./types").DiffRow} DiffRow */
/** @typedef {import("./types").LineSelection} LineSelection */

const ui = require("@opencode/ui");
const format = require("./format");
const prompts = require("./prompts");
const { parsePatch, lineForSide, anchorForRow } = require("./diff");
const { badge, avatar } = require("./format-ui");

/** @param {Record<string, any>} options */
function createDiffRenderer(options) {
    const state = options.state;
    const notify = options.notify;
    const System = options.System;
    const uiState = options.uiState;
    const editors = options.editors;
    const actions = options.actions;
    const interaction = options.interaction;
    const times = options.times;

    /** @param {View} view @param {Scope} scope @param {PrSummary} pr @param {ReviewThread} thread @returns {UiNode} */
    function renderThreadCard(view, scope, pr, thread) {
        const threadUi = uiState.threadUi(scope, thread);
        const root = thread.comments && thread.comments[0];
        const commentCount = thread.comments ? thread.comments.length : 0;

        const children = [];
        if (!thread.isResolved) {
            const headChildren = [
                ui.icon("comment", { size: 14, color: "icon-weak" }),
                ui.text("Unresolved", { size: 12, weight: "medium", color: "text-strong" }),
            ];
            if (thread.isOutdated) headChildren.push(badge("Outdated"));
            headChildren.push(
                ui.text(`${commentCount} ${commentCount === 1 ? "comment" : "comments"}`, { size: 12, color: "text-weak" }),
            );
            headChildren.push(ui.spacer());
            if (root && root.url) {
                headChildren.push(
                    ui.iconButton({
                        key: `thread-open-${thread.id}`,
                        icon: "arrow-up-right",
                        label: "Open thread on GitHub",
                        help: "Open on GitHub",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => System.OpenExternal(root.url)),
                    }),
                );
            }
            children.push(ui.row({ w: "full", gap: 6, align: "center" }, headChildren));
        }

        const comments = thread.comments || [];
        for (let index = 0; index < comments.length; index++) {
            const comment = comments[index];
            const author = comment.author ? comment.author.login : "ghost";
            const display = comment.author && comment.author.name ? comment.author.name : author;
            const commentHeadChildren = [
                ui.text(`@${author}`, { size: 12, weight: "medium", color: "text-strong" }),
                ui.text(times.relativeTime(comment.createdAt), {
                    size: 11,
                    color: "text-weaker",
                    help: times.absoluteTime(comment.createdAt),
                }),
            ];
            if (comment.updatedAt && comment.updatedAt !== comment.createdAt) {
                commentHeadChildren.push(ui.text("· edited", { size: 11, color: "text-weaker" }));
            }
            const commentChildren = [ui.row({ w: "full", gap: 6, align: "center", wrap: true }, commentHeadChildren)];
            if (comment.body && comment.body.trim().length > 0) {
                commentChildren.push(ui.markdown({ source: comment.body, size: 12, w: "full" }));
            } else {
                commentChildren.push(ui.text("(empty)", { size: 12, color: "text-weaker" }));
            }
            children.push(
                ui.row(
                    {
                        key: `thread-comment-${thread.id}-${comment.id}`,
                        w: "full",
                        gap: 8,
                        align: "start",
                        pl: index > 0 ? 16 : 0,
                    },
                    [
                        avatar(display, 24),
                        ui.col({ w: "full", grow: 1, minW: 0, gap: 4 }, commentChildren),
                    ],
                ),
            );
        }

        if (threadUi.error) {
            children.push(ui.text(threadUi.error, { size: 12, color: "status-danger", wrap: true }));
        }

        if (threadUi.replying) {
            const editor = editors.replyEditorFor(scope, thread.id);
            children.push(
                ui.col({ w: "full", gap: 6 }, [
                    ui.field({
                        key: `thread-reply-${thread.id}`,
                        editor,
                        multiline: true,
                        placeholder: "Write a reply…",
                        disabled: threadUi.busy != null,
                        onSubmit: view.Handler(() => {
                            void actions.submitReply(scope, pr, thread);
                        }),
                    }),
                    ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                        ui.button({
                            text: "Send reply",
                            size: "small",
                            variant: "contrast",
                            loading: threadUi.busy === "reply",
                            disabled: threadUi.busy != null,
                            onPress: view.Handler(() => {
                                void actions.submitReply(scope, pr, thread);
                            }),
                        }),
                        ui.button({
                            text: "Cancel",
                            size: "small",
                            variant: "ghost",
                            disabled: threadUi.busy != null,
                            onPress: view.Handler(() => {
                                threadUi.replying = false;
                                threadUi.error = null;
                                notify();
                            }),
                        }),
                        ui.text("Ctrl/⌘ + Enter to send", { size: 11, color: "text-weaker" }),
                    ]),
                ]),
            );
        }

        const actionChildren = [
            ui.button({
                text: "Reply",
                icon: "comment",
                size: "small",
                variant: "ghost",
                disabled: !root || threadUi.busy != null,
                onPress: view.Handler(() => {
                    if (!threadUi.replying) editors.replyEditorFor(scope, thread.id);
                    threadUi.replying = !threadUi.replying;
                    threadUi.error = null;
                    notify();
                }),
            }),
            ui.button({
                text: thread.isResolved ? "Unresolve" : "Resolve",
                icon: thread.isResolved ? "arrow-undo-down" : "check",
                size: "small",
                variant: "ghost",
                loading: threadUi.busy === "resolve",
                disabled: threadUi.busy != null,
                onPress: view.Handler(() => {
                    void actions.toggleResolved(scope, pr, thread);
                }),
            }),
            ui.button({
                text: "Ask agent",
                icon: "prompt",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => actions.askAgent(scope, prompts.buildThreadPrompt(pr, thread))),
            }),
        ];
        if (thread.isResolved && root && root.url) {
            actionChildren.push(
                ui.iconButton({
                    key: `thread-open-${thread.id}`,
                    icon: "arrow-up-right",
                    label: "Open thread on GitHub",
                    help: "Open on GitHub",
                    size: "small",
                    variant: "ghost",
                    onPress: view.Handler(() => System.OpenExternal(root.url)),
                }),
            );
        }
        children.push(ui.row({ w: "full", gap: 4, wrap: true }, actionChildren));

        if (thread.isResolved) {
            return ui.col(
                {
                    key: `thread-${thread.id}`,
                    w: "full",
                    fill: "surface-1",
                    border: "border-weak",
                    borderWidth: 1,
                    radius: 6,
                    pad: 8,
                    gap: 4,
                },
                [
                    ui.collapsible(
                        {
                            key: `thread-toggle-${thread.id}`,
                            w: "full",
                            title: `Resolved thread · @${root && root.author ? root.author.login : "ghost"} · ${commentCount} ${commentCount === 1 ? "comment" : "comments"}`,
                            icon: "check",
                            badge: thread.isOutdated ? "Outdated" : undefined,
                            open: Boolean(threadUi.expanded),
                            ghost: true,
                            size: "small",
                            onToggle: view.Handler((event) => {
                                threadUi.expanded = Boolean(event.open);
                                notify();
                            }),
                        },
                        [ui.col({ w: "full", gap: 6 }, children)],
                    ),
                ],
            );
        }

        return ui.col(
            {
                key: `thread-${thread.id}`,
                w: "full",
                fill: "surface-1",
                border: "border-weak",
                borderWidth: 1,
                radius: 6,
                pad: 8,
                gap: 6,
            },
            children,
        );
    }

    /** @param {View} view @param {string} prDraftKey @param {Draft} draft @returns {UiNode} */
    function renderDraftCard(view, prDraftKey, draft) {
        const editor = editors.ensureDraftEditor(prDraftKey, draft);
        return ui.col(
            {
                key: `draft-${draft.id}`,
                w: "full",
                fill: "status-warning-bg",
                border: "border-weak",
                borderWidth: 1,
                radius: 6,
                pad: 8,
                gap: 6,
            },
            [
                ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                    ui.text("Pending review comment", { size: 11, weight: "medium", color: "status-warning" }),
                    ui.text(format.formatCommentLocation(draft.path, draft.startLine, draft.line, draft.side), {
                        size: 11,
                        color: "text-weak",
                        truncate: true,
                        shrink: true,
                    }),
                    ui.spacer(),
                    ui.button({
                        text: "Remove",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => actions.removeDraft(prDraftKey, draft.id)),
                    }),
                ]),
                ui.field({
                    key: `draft-field-${draft.id}`,
                    editor,
                    multiline: true,
                    w: "full",
                    placeholder: "Write your review comment…",
                }),
                ui.text("Included when you submit your review.", { size: 11, color: "text-weaker" }),
            ],
        );
    }

    /** @param {View} view @param {Scope} scope @param {PrSummary} pr @returns {UiNode | null} */
    function renderInlineEditor(view, scope, pr) {
        const current = editors.inline();
        if (!current) return null;
        const editor = current.editor;
        return ui.col(
            {
                key: `inline-editor-${current.key}`,
                w: "full",
                fill: "status-warning-bg",
                border: "border-weak",
                borderWidth: 1,
                radius: 6,
                pad: 8,
                gap: 6,
            },
            [
                ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                    ui.text("New review comment", { size: 11, weight: "medium", color: "text-weak" }),
                    ui.text(
                        format.formatCommentLocation(
                            current.filePath,
                            current.startLine,
                            current.line,
                            current.startSide || current.side,
                        ),
                        {
                            size: 11,
                            color: "text-weak",
                            truncate: true,
                            shrink: true,
                        },
                    ),
                ]),
                ui.field({
                    key: `inline-field-${current.key}`,
                    editor,
                    multiline: true,
                    placeholder:
                        current.startLine != null
                            ? `Leave a comment on lines ${format.formatLineRange(current.startLine, current.line)}…`
                            : "Leave a comment on this line…",
                    onSubmit: view.Handler(() => actions.submitInlineEditor(scope, pr)),
                }),
                ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                    ui.button({
                        text: "Add to review",
                        size: "small",
                        variant: "contrast",
                        onPress: view.Handler(() => actions.submitInlineEditor(scope, pr)),
                    }),
                    ui.button({
                        text: "Cancel",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => actions.closeInlineEditor()),
                    }),
                    ui.text("Ctrl/⌘ + Enter to add", { size: 11, color: "text-weaker" }),
                ]),
            ],
        );
    }

    /** @param {View} view @param {Scope} scope @param {LineSelection} selection @returns {UiNode} */
    function renderLineSelectionAction(view, scope, selection) {
        const range = format.formatLineRange(selection.startLine, selection.line);
        const sideLabel = selection.side === "LEFT" ? "old" : "new";
        const label = selection.startLine != null ? `Lines ${range}` : `Line ${range}`;
        return ui.col(
            {
                key: "ghr-line-selection-action",
                w: "full",
                fill: "status-info-bg",
                border: "status-info",
                borderWidth: 1,
                radius: 6,
                pad: 6,
                gap: 6,
            },
            [
                ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                    ui.icon("comment", { size: 14, color: "status-info" }),
                    ui.text(`${label} · ${sideLabel} side`, {
                        size: 12,
                        color: "text-strong",
                        truncate: true,
                        shrink: true,
                        noWrap: true,
                    }),
                    ui.spacer(),
                    ui.button({
                        key: "ghr-line-selection-add",
                        text: "Add review comment",
                        icon: "plus",
                        size: "small",
                        variant: "contrast",
                        onPress: view.Handler(() => {
                            actions.openInlineEditor(
                                scope,
                                selection.filePath,
                                selection.side,
                                selection.line,
                                selection.startLine,
                                selection.side,
                            );
                        }),
                    }),
                    ui.button({
                        key: "ghr-line-selection-cancel",
                        text: "Cancel",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => {
                            interaction.cancelSelection();
                        }),
                    }),
                ]),
            ],
        );
    }

    /**
     * @param {View} view
     * @param {Scope} scope
     * @param {string} sessionId
     * @param {PrSummary} pr
     * @param {PrFile} file
     * @param {ReviewThread[]} threads
     * @param {string} prDraftKey
     * @param {boolean} showResolved
     * @param {number} diffPaneWidth
     * @param {boolean} wrapLines
     * @returns {UiNode}
     */
    function renderDiffContent(view, scope, sessionId, pr, file, threads, prDraftKey, showResolved, diffPaneWidth, wrapLines) {
        const hunks = parsePatch(file.patch);
        // In unwrapped mode hunks are as wide as the longest code line (the pane scrolls
        // horizontally), so give inline review cards an explicit pane-bounded width instead
        // of letting their layout width depend on the hunk.
        const attachmentMaxW = Math.max(200, Math.min(860, diffPaneWidth));
        const outdatedMaxW = Math.max(200, Math.min(784, diffPaneWidth));
        const anchors = new Set();
        /** @type {DiffRow[]} */
        const rowObjects = [];
        /** @type {{ start: number; end: number }[]} */
        const hunkBounds = [];
        for (const hunk of hunks) {
            const hunkStart = rowObjects.length;
            for (const row of hunk.rows) {
                rowObjects.push(row);
                if (row.newLine != null) anchors.add(`RIGHT:${row.newLine}`);
                if (row.oldLine != null) anchors.add(`LEFT:${row.oldLine}`);
            }
            hunkBounds.push({ start: hunkStart, end: rowObjects.length - 1 });
        }
        const selection = interaction.selectionForFile(scope, file.path);
        const selectionStart = selection ? (selection.startLine != null ? selection.startLine : selection.line) : null;
        /** @type {Map<string, ReviewThread[]>} */
        const inlineThreads = new Map();
        const outdated = [];
        for (const thread of threads) {
            const side = thread.side || (thread.line != null ? "RIGHT" : null);
            const line = thread.line;
            const key = side && line != null ? `${side}:${line}` : null;
            if (key && anchors.has(key)) {
                const list = inlineThreads.get(key) || [];
                list.push(thread);
                inlineThreads.set(key, list);
            } else {
                outdated.push(thread);
            }
        }
        const fileDrafts = state.draftsFor(prDraftKey).filter((/** @type {Draft} */ draft) => draft.path === file.path);
        /** @type {Map<string, Draft[]>} */
        const draftIndex = new Map();
        for (const draft of fileDrafts) {
            const key = `${draft.side}:${draft.line}`;
            const list = draftIndex.get(key) || [];
            list.push(draft);
            draftIndex.set(key, list);
        }
        /** @param {ReviewThread} thread */
        const visible = (thread) => showResolved || !thread.isResolved;
        /** @param {string | null} key @returns {ReviewThread[]} */
        const threadsAt = (key) => (key ? (inlineThreads.get(key) || []).filter(visible) : []);
        /** @param {string | null} key @returns {Draft[]} */
        const draftsAt = (key) => (key ? draftIndex.get(key) || [] : []);

        const children = [];
        if (hunks.length === 0) {
            children.push(
                ui.row(
                    {
                        key: "ghr-no-patch",
                        w: "full",
                        gap: 10,
                        align: "start",
                        pad: 16,
                    },
                    [
                        ui.icon("file-document", { size: 20, color: "icon-weak" }),
                        ui.col({ grow: 1, minW: 0, gap: 4 }, [
                            ui.text("No text diff available", { size: 13, weight: "semibold", color: "text-strong" }),
                            ui.text(
                                "This file may be binary, too large for the GitHub patch API, or renamed without content changes.",
                                { size: 12, color: "text-weak", wrap: true },
                            ),
                        ]),
                    ],
                ),
            );
        } else {
            let flatIndex = 0;
            for (let hunkIndex = 0; hunkIndex < hunks.length; hunkIndex++) {
                const hunk = hunks[hunkIndex];
                const bounds = hunkBounds[hunkIndex];
                const hunkHeaderChildren = [
                    ui.text(hunk.header, { size: 11, mono: true, color: "text-weak", noWrap: true }),
                ];
                if (hunk.section) {
                    hunkHeaderChildren.push(
                        ui.text(hunk.section, { size: 11, color: "text-weaker", truncate: true, shrink: true, noWrap: true }),
                    );
                }
                const hunkChildren = [
                    ui.row(
                        {
                            key: `hunk-header-${hunkIndex}`,
                            w: "full",
                            gap: 8,
                            px: 8,
                            py: 4,
                            fill: "surface-1",
                            border: "border-weak",
                            borderWidth: 1,
                        },
                        hunkHeaderChildren,
                    ),
                ];
                for (let rowIndex = 0; rowIndex < hunk.rows.length; rowIndex++) {
                    const row = hunk.rows[rowIndex];
                    const currentIndex = flatIndex++;
                    const rightKey = row.newLine != null ? `RIGHT:${row.newLine}` : null;
                    const leftKey = row.oldLine != null ? `LEFT:${row.oldLine}` : null;
                    const anchor = anchorForRow(row);
                    const fill = row.kind === "add" ? "status-success-bg" : row.kind === "del" ? "status-danger-bg" : undefined;
                    const selectedLine = selection ? lineForSide(row, selection.side) : null;
                    const rowSelected =
                        selection != null &&
                        selectedLine != null &&
                        selectedLine >= selectionStart &&
                        selectedLine <= selection.line;
                    const selectionHere =
                        selection != null &&
                        !selection.dragging &&
                        selectedLine != null &&
                        selectedLine === selection.line;
                    /** @type {UiBoxProps} */
                    const rowProps = {
                        key: `row-${hunkIndex}-${rowIndex}`,
                        w: "full",
                        gap: 0,
                        align: wrapLines ? "start" : "center",
                        hoverGroup: true,
                        hover: "surface-hover",
                        selected: rowSelected,
                        onHover: view.Handler((event) => {
                            if (event.entered) interaction.handleRowHover(scope, file.path, currentIndex);
                        }),
                    };
                    if (rowSelected) rowProps.fill = "surface-selected";
                    else if (fill) rowProps.fill = fill;
                    /** @param {UiEvent} event */
                    const startAnchorDrag = (event) => {
                        if (anchor == null) return;
                        interaction.handleLineDrag(
                            scope,
                            file,
                            anchor.side,
                            currentIndex,
                            rowObjects,
                            bounds.start,
                            bounds.end,
                            event,
                        );
                    };
                    const addButton =
                        anchor != null
                            ? ui.box({ key: `add-comment-wrap-${hunkIndex}-${rowIndex}`, revealOnHover: true }, [
                                  ui.box(
                                      {
                                          key: `add-comment-${hunkIndex}-${rowIndex}`,
                                          w: 24,
                                          h: 24,
                                          radius: 4,
                                          center: true,
                                          role: "button",
                                          label: "Add a review comment on this line",
                                          help: "Add a review comment on this line",
                                          focusable: true,
                                          cursor: "pointer",
                                          hover: "surface-hover",
                                          press: "surface-press",
                                          onPress: view.Handler(() => {
                                              if (interaction.plusClickBlocked()) return;
                                              actions.openInlineEditor(scope, file.path, anchor.side, anchor.line);
                                          }),
                                          onDrag: view.Handler(startAnchorDrag),
                                      },
                                      [ui.icon("plus", { size: 14, color: "icon-base" })],
                                  ),
                              ])
                            : null;
                    /** @param {number | null} line */
                    const lineCell = (line) =>
                        ui.text(line != null ? String(line) : "", {
                            w: 42,
                            size: 11,
                            mono: true,
                            tabular: true,
                            color: "text-weaker",
                            textAlign: "end",
                            noWrap: true,
                            px: 4,
                        });
                    const rowChildren = [
                        lineCell(row.oldLine),
                        lineCell(row.newLine),
                        ui.row({ w: 44, gap: 0, align: "center", justify: "center" }, [
                            ui.text(row.kind === "add" ? "+" : row.kind === "del" ? "−" : " ", {
                                size: 12,
                                mono: true,
                                color: row.kind === "add" ? "status-success" : row.kind === "del" ? "status-danger" : "text-weaker",
                            }),
                            addButton,
                        ]),
                        // Unwrapped mode scrolls horizontally, so rows must stay single-line: wrapping
                        // text in a scrollX container makes hunk height depend on measured width and
                        // leaves a large blank gap before the next hunk. Wrap mode drops scrollX, so
                        // rows can wrap at the real pane width without that mismatch.
                        ui.text(row.content || " ", {
                            grow: 1,
                            size: 12,
                            mono: true,
                            lineHeight: 18,
                            color: "text-base",
                            ...(wrapLines ? { wrap: true } : { noWrap: true }),
                            selectable: true,
                        }),
                    ];
                    hunkChildren.push(ui.row(rowProps, rowChildren));

                    const attachments = [];
                    for (const thread of threadsAt(leftKey)) attachments.push(renderThreadCard(view, scope, pr, thread));
                    for (const thread of threadsAt(rightKey)) attachments.push(renderThreadCard(view, scope, pr, thread));
                    for (const draft of draftsAt(leftKey)) attachments.push(renderDraftCard(view, prDraftKey, draft));
                    for (const draft of draftsAt(rightKey)) attachments.push(renderDraftCard(view, prDraftKey, draft));
                    if (selectionHere) {
                        attachments.push(renderLineSelectionAction(view, scope, selection));
                    }
                    const currentInline = editors.inline();
                    const editorHere =
                        currentInline != null &&
                        currentInline.scope.serverId === scope.serverId &&
                        currentInline.scope.directory === scope.directory &&
                        currentInline.filePath === file.path &&
                        ((currentInline.side === "RIGHT" && currentInline.line === row.newLine) ||
                            (currentInline.side === "LEFT" && currentInline.line === row.oldLine));
                    if (editorHere) {
                        const inline = renderInlineEditor(view, scope, pr);
                        if (inline) attachments.push(inline);
                    }
                    if (attachments.length > 0) {
                        hunkChildren.push(
                            ui.col(
                                {
                                    key: `row-attachments-${hunkIndex}-${rowIndex}`,
                                    w: attachmentMaxW,
                                    pl: 92,
                                    pr: 8,
                                    py: 2,
                                    gap: 4,
                                },
                                attachments,
                            ),
                        );
                    }
                }
                children.push(ui.col({ key: `hunk-${hunkIndex}`, w: "full", gap: 0 }, hunkChildren));
            }
        }

        const outdatedVisible = outdated.filter(visible);
        if (outdatedVisible.length > 0) {
            const fileUi = uiState.fileUi(scope);
            const outdatedOpen = fileUi.outdatedOpenByPath.get(file.path) !== false;
            const outdatedChildren = [];
            for (const thread of outdatedVisible) outdatedChildren.push(renderThreadCard(view, scope, pr, thread));
            children.push(
                ui.col({ key: "ghr-outdated", w: outdatedMaxW, pad: 12, gap: 6 }, [
                    ui.collapsible(
                        {
                            key: "ghr-outdated-toggle",
                            w: "full",
                            title: `Outdated threads (${outdatedVisible.length})`,
                            icon: "clock",
                            open: outdatedOpen,
                            ghost: true,
                            onToggle: view.Handler((event) => {
                                fileUi.outdatedOpenByPath.set(file.path, Boolean(event.open));
                                notify();
                            }),
                        },
                        [ui.col({ w: "full", gap: 6 }, outdatedChildren)],
                    ),
                ]),
            );
        }

        return ui.col(
            {
                key: `ghr-diff-content-${file.path}`,
                w: "full",
                grow: 1,
                minH: 0,
                minW: 0,
                scrollY: true,
                ...(wrapLines ? {} : { scrollX: true }),
            },
            children,
        );
    }

    return { renderDiffContent };
}

module.exports = { createDiffRenderer };
