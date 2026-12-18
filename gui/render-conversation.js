// Conversation tab: PR description, timeline of comments and review events, and the
// new conversation comment box.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").IssueComment} IssueComment */
/** @typedef {import("./types").PrReview} PrReview */
/** @typedef {import("./types").ReviewEntry} ReviewEntry */

const ui = require("@opencode/ui");
const format = require("./format");
const { badge, avatar, reviewIcon, reviewColor, reviewVerb, renderErrorBlock } = require("./format-ui");

/** @type {IssueComment[]} */
const EMPTY_COMMENTS = [];
/** @type {PrReview[]} */
const EMPTY_REVIEWS = [];

/** @param {Record<string, any>} options */
function createConversationRenderer(options) {
    const uiState = options.uiState;
    const editors = options.editors;
    const actions = options.actions;
    const times = options.times;
    const System = options.System;
    const refresh = options.refresh;

    /** @param {View} view @param {Scope} scope @param {PrSummary} pr @param {ReviewEntry | undefined} review @returns {UiNode} */
    function renderConversationTab(view, scope, pr, review) {
        const comments = review ? review.comments : EMPTY_COMMENTS;
        const reviews = review ? review.reviews : EMPTY_REVIEWS;
        const loading = review ? review.loading : true;
        const error = review ? review.conversationError : null;
        const convUi = uiState.conversationUi(scope);
        const children = [];

        if (comments.length === 0 && reviews.length === 0 && !loading && error) {
            children.push(renderErrorBlock(view, error, () => refresh(scope)));
        }
        if (!error || comments.length > 0 || reviews.length > 0) {
            const descriptionHeadChildren = [
                avatar((pr.author && (pr.author.name || pr.author.login)) || "ghost", 28),
                ui.col({ grow: 1, minW: 0, gap: 2 }, [
                    ui.row({ gap: 6, align: "center", wrap: true }, [
                        ui.text(`@${pr.author ? pr.author.login : "ghost"}`, {
                            size: 12,
                            weight: "medium",
                            color: "text-strong",
                        }),
                        ui.text("opened this pull request", { size: 12, color: "text-weak" }),
                        ui.text(times.relativeTime(pr.createdAt), {
                            size: 11,
                            color: "text-weaker",
                            help: times.absoluteTime(pr.createdAt),
                        }),
                    ]),
                    pr.author && pr.author.name
                        ? ui.text(pr.author.name, { size: 11, color: "text-weak" })
                        : null,
                ]),
            ];
            const decision = format.reviewDecisionLabel(pr.reviewDecision);
            if (decision) descriptionHeadChildren.push(badge(decision));
            const descriptionChildren = [ui.row({ w: "full", gap: 8, align: "center", wrap: true }, descriptionHeadChildren)];
            descriptionChildren.push(
                pr.body && pr.body.trim().length > 0
                    ? ui.markdown({ source: pr.body, w: "full" })
                    : ui.text("No description provided.", { size: 12, color: "text-weak" }),
            );
            children.push(
                ui.col(
                    {
                        key: "ghr-pr-description",
                        w: "full",
                        fill: "surface-1",
                        border: "border-weak",
                        borderWidth: 1,
                        radius: 6,
                        pad: 10,
                        gap: 8,
                    },
                    descriptionChildren,
                ),
            );

            /** @type {Array<{ kind: "comment"; id: string; time: string; comment: IssueComment } | { kind: "review"; id: string; time: string; review: PrReview }>} */
            const events = [];
            for (const comment of comments) {
                events.push({ kind: "comment", id: `comment:${comment.id}`, time: comment.createdAt, comment });
            }
            for (const reviewItem of reviews) {
                events.push({ kind: "review", id: `review:${reviewItem.id}`, time: reviewItem.submittedAt || "", review: reviewItem });
            }
            events.sort((a, b) => String(a.time).localeCompare(String(b.time)));

            for (const event of events) {
                if (event.kind === "comment") {
                    const comment = event.comment;
                    const author = comment.author ? comment.author.login : "ghost";
                    const isAuthor = pr.author && pr.author.login === author;
                    const commentHeadChildren = [
                        avatar((comment.author && (comment.author.name || comment.author.login)) || "ghost", 26),
                        ui.row({ gap: 6, align: "center", wrap: true, grow: 1 }, [
                            ui.text(`@${author}`, { size: 12, weight: "medium", color: "text-strong" }),
                            ui.text(times.relativeTime(comment.createdAt), {
                                size: 11,
                                color: "text-weaker",
                                help: times.absoluteTime(comment.createdAt),
                            }),
                        ]),
                    ];
                    if (isAuthor) commentHeadChildren.push(badge("Author"));
                    if (comment.association && comment.association !== "NONE") {
                        commentHeadChildren.push(badge(String(comment.association).toLowerCase()));
                    }
                    if (comment.url) {
                        commentHeadChildren.push(
                            ui.iconButton({
                                key: `comment-open-${comment.id}`,
                                icon: "arrow-up-right",
                                label: "Open comment on GitHub",
                                help: "Open on GitHub",
                                size: "small",
                                variant: "ghost",
                                onPress: view.Handler(() => System.OpenExternal(comment.url)),
                            }),
                        );
                    }
                    const eventChildren = [ui.row({ w: "full", gap: 8, align: "center", wrap: true }, commentHeadChildren)];
                    eventChildren.push(ui.markdown({ source: comment.body, w: "full" }));
                    eventChildren.push(
                        ui.row({ w: "full" }, [
                            ui.button({
                                key: `comment-ask-${comment.id}`,
                                text: "Ask agent about this comment",
                                size: "small",
                                variant: "ghost",
                                help: "Add a compact PR summary prompt to the composer",
                                onPress: view.Handler(() =>
                                    actions.askAgent(
                                        scope,
                                        `Help me respond to the comment by @${author} on pull request #${pr.number}: "${pr.title}" (${pr.url}).\n\nComment:\n${String(comment.body).trim().slice(0, 2000)}\n\nUse the GitHub CLI (\`gh\`) in this repository to inspect the PR and the full discussion if you need more context, then suggest a reply or make the requested change.`,
                                    ),
                                ),
                            }),
                        ]),
                    );
                    children.push(
                        ui.col(
                            {
                                key: `comment-${comment.id}`,
                                w: "full",
                                fill: "surface-1",
                                border: "border-weak",
                                borderWidth: 1,
                                radius: 6,
                                pad: 10,
                                gap: 8,
                            },
                            eventChildren,
                        ),
                    );
                } else {
                    const item = event.review;
                    const author = item.author ? item.author.login : "ghost";
                    const reviewHeadChildren = [
                        ui.icon(reviewIcon(item.state), { size: 14, color: reviewColor(item.state) }),
                        ui.row({ gap: 4, align: "center", wrap: true, grow: 1 }, [
                            ui.text(`@${author}`, { size: 12, weight: "medium", color: "text-strong" }),
                            ui.text(reviewVerb(item.state), { size: 12, color: "text-weak" }),
                            item.submittedAt
                                ? ui.text(times.relativeTime(item.submittedAt), {
                                      size: 11,
                                      color: "text-weaker",
                                      help: times.absoluteTime(item.submittedAt),
                                  })
                                : null,
                        ]),
                    ];
                    if (item.url) {
                        reviewHeadChildren.push(
                            ui.iconButton({
                                key: `review-open-${item.id}`,
                                icon: "arrow-up-right",
                                label: "Open review on GitHub",
                                help: "Open on GitHub",
                                size: "small",
                                variant: "ghost",
                                onPress: view.Handler(() => System.OpenExternal(item.url)),
                            }),
                        );
                    }
                    const reviewChildren = [ui.row({ w: "full", gap: 6, align: "center", wrap: true }, reviewHeadChildren)];
                    if (item.body && item.body.trim().length > 0) {
                        reviewChildren.push(ui.markdown({ source: item.body, w: "full" }));
                    }
                    const reviewNotes = Array.isArray(item.comments) ? item.comments : [];
                    for (const note of reviewNotes) {
                        const noteAuthor = note.author ? note.author.login : "ghost";
                        const noteLocation = `${note.path}:${note.line != null ? note.line : note.originalLine != null ? note.originalLine : "?"}`;
                        const noteHeadChildren = [
                            ui.icon("comment", { size: 13, color: "icon-weak" }),
                            ui.text(noteLocation, { size: 11, mono: true, color: "text-weak", truncate: true, shrink: true }),
                        ];
                        if (note.side) noteHeadChildren.push(ui.text(note.side === "LEFT" ? "old side" : "new side", { size: 11, color: "text-weaker" }));
                        noteHeadChildren.push(ui.text(`@${noteAuthor}`, { size: 11, color: "text-weaker" }));
                        noteHeadChildren.push(ui.spacer());
                        if (note.url) {
                            noteHeadChildren.push(
                                ui.iconButton({
                                    key: `review-note-open-${note.id}`,
                                    icon: "arrow-up-right",
                                    label: "Open comment on GitHub",
                                    help: "Open on GitHub",
                                    size: "small",
                                    variant: "ghost",
                                    onPress: view.Handler(() => System.OpenExternal(note.url)),
                                }),
                            );
                        }
                        const noteChildren = [ui.row({ w: "full", gap: 6, align: "center", wrap: true }, noteHeadChildren)];
                        if (note.body && note.body.trim().length > 0) {
                            noteChildren.push(ui.markdown({ source: note.body, size: 12, w: "full" }));
                        }
                        reviewChildren.push(
                            ui.col(
                                {
                                    key: `review-note-${item.id}-${note.id}`,
                                    w: "full",
                                    fill: "surface-2",
                                    border: "border-weak",
                                    borderWidth: 1,
                                    radius: 4,
                                    pad: 6,
                                    gap: 4,
                                },
                                noteChildren,
                            ),
                        );
                    }
                    if (!item.body || item.body.trim().length === 0) {
                        if (reviewNotes.length === 0) {
                            reviewChildren.push(
                                ui.text("No summary or inline comments.", { size: 12, color: "text-weaker" }),
                            );
                        }
                    }
                    children.push(
                        ui.col(
                            {
                                key: `review-${item.id}`,
                                w: "full",
                                fill: "surface-1",
                                border: "border-weak",
                                borderWidth: 1,
                                radius: 6,
                                pad: 10,
                                gap: 8,
                            },
                            reviewChildren,
                        ),
                    );
                }
            }

            if (loading && comments.length === 0 && reviews.length === 0) {
                children.push(
                    ui.col({ key: "ghr-conversation-loading", w: "full", center: true, pad: 16, gap: 8 }, [
                        ui.loader({ size: 20 }),
                        ui.text("Loading conversation…", { size: 12, color: "text-weak" }),
                    ]),
                );
            }

            const newCommentChildren = [
                ui.row({ w: "full", gap: 6, align: "center" }, [
                    ui.icon("comment", { size: 14, color: "icon-weak" }),
                    ui.text("Add a comment", { size: 12, weight: "medium", color: "text-strong" }),
                ]),
                ui.field({
                    key: "ghr-comment-field",
                    editor: editors.commentEditor,
                    multiline: true,
                    placeholder: "Leave a comment on this pull request…",
                    disabled: convUi.busy,
                    onSubmit: view.Handler(() => {
                        void actions.submitConversationComment(scope, pr);
                    }),
                }),
            ];
            if (convUi.error) {
                newCommentChildren.push(ui.text(convUi.error, { size: 12, color: "status-danger", wrap: true }));
            }
            newCommentChildren.push(
                ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                    ui.button({
                        text: "Comment",
                        icon: "comment",
                        size: "small",
                        variant: "contrast",
                        loading: convUi.busy,
                        disabled: convUi.busy,
                        onPress: view.Handler(() => {
                            void actions.submitConversationComment(scope, pr);
                        }),
                    }),
                    ui.text("Posts to GitHub as a conversation comment.", { size: 11, color: "text-weaker" }),
                ]),
            );
            children.push(
                ui.col(
                    {
                        key: "ghr-new-comment",
                        w: "full",
                        fill: "surface-1",
                        border: "border-weak",
                        borderWidth: 1,
                        radius: 6,
                        pad: 10,
                        gap: 8,
                    },
                    newCommentChildren,
                ),
            );
        }

        return ui.col(
            {
                key: "ghr-conversation",
                w: "full",
                grow: 1,
                minH: 0,
                scrollY: true,
                pad: 12,
                gap: 10,
            },
            children,
        );
    }

    return { renderConversationTab };
}

module.exports = { createConversationRenderer };
