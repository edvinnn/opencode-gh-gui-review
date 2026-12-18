// Review dialog: action select, summary editor and the list of pending inline comment
// drafts submitted together as one GitHub review.

/** @typedef {import("./types").ReviewDialogState} ReviewDialogState */
/** @typedef {import("./types").Draft} Draft */

const ui = require("@opencode/ui");
const format = require("./format");

/**
 * @param {{
 *   state: { draftsFor(key: string): Draft[] },
 *   editors: { summaryEditor: Editor },
 *   actions: { removeDraft(key: string, id: string): void, submitReview(): Promise<void> },
 *   Dialog: { Close(): void },
 *   notify: () => void,
 *   reviewDialog: ReviewDialogState,
 * }} options
 */
function createDialogRenderer(options) {
    const state = options.state;
    const editors = options.editors;
    const actions = options.actions;
    const Dialog = options.Dialog;
    const notify = options.notify;
    const reviewDialog = options.reviewDialog;

    /** @param {View} view @returns {UiNode | null} */
    function renderReviewDialog(view) {
        const pr = reviewDialog.pr;
        const scope = reviewDialog.scope;
        const prDraftKey = reviewDialog.draftKey;
        if (!pr || !scope) return null;
        const drafts = state.draftsFor(prDraftKey);
        const action = reviewDialog.action;
        const busy = reviewDialog.busy;
        let eventHint = "Leave a general review comment without approving or blocking.";
        if (action === "APPROVE") eventHint = "Approving confirms the changes are ready to merge.";
        else if (action === "REQUEST_CHANGES") eventHint = "Requesting changes asks the author to update the pull request before merging.";
        let submitLabel = "Submit review";
        if (action === "APPROVE") submitLabel = "Approve pull request";
        else if (action === "REQUEST_CHANGES") submitLabel = "Request changes";

        const bodyChildren = [
            ui.text(`#${pr.number} ${pr.title}`, { size: 12, color: "text-weak", wrap: true }),
            ui.col({ w: "full", gap: 4 }, [
                ui.text("Review action", { size: 12, weight: "medium", color: "text-strong" }),
                ui.select({
                    key: "ghr-review-action",
                    w: "full",
                    value: action,
                    disabled: busy,
                    options: [
                        { value: "COMMENT", label: "Comment" },
                        { value: "APPROVE", label: "Approve" },
                        { value: "REQUEST_CHANGES", label: "Request changes" },
                    ],
                    onChange: view.Handler((event) => {
                        if (event.value === "COMMENT" || event.value === "APPROVE" || event.value === "REQUEST_CHANGES") {
                            reviewDialog.action = event.value;
                            notify();
                        }
                    }),
                }),
                ui.text(eventHint, { size: 11, color: "text-weaker", wrap: true }),
            ]),
            ui.col({ w: "full", gap: 4 }, [
                ui.text("Review summary", { size: 12, weight: "medium", color: "text-strong" }),
                ui.field({
                    key: "ghr-review-summary",
                    editor: editors.summaryEditor,
                    multiline: true,
                    placeholder: "Leave a summary for the author…",
                    disabled: busy,
                }),
            ]),
        ];

        const draftChildren = [ui.text(`Inline comments (${drafts.length})`, { size: 12, weight: "medium", color: "text-strong" })];
        if (drafts.length === 0) {
            draftChildren.push(
                ui.text("No inline comments yet. Hover a line in the Files tab and click + to add one.", {
                    size: 12,
                    color: "text-weaker",
                    wrap: true,
                }),
            );
        } else {
            const rows = [];
            for (const draft of drafts) {
                rows.push(
                    ui.col(
                        {
                            key: `dialog-draft-${draft.id}`,
                            w: "full",
                            fill: "surface-1",
                            border: "border-weak",
                            borderWidth: 1,
                            radius: 4,
                            pad: 6,
                            gap: 4,
                        },
                        [
                            ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                                ui.text(format.formatCommentLocation(draft.path, draft.startLine, draft.line, draft.side), {
                                    size: 11,
                                    weight: "medium",
                                    color: "text-strong",
                                    truncate: true,
                                    shrink: true,
                                }),
                                ui.spacer(),
                                ui.button({
                                    text: "Remove",
                                    size: "small",
                                    variant: "ghost",
                                    disabled: busy,
                                    onPress: view.Handler(() => actions.removeDraft(prDraftKey, draft.id)),
                                }),
                            ]),
                            draft.body.trim()
                                ? ui.text(draft.body.trim(), { size: 12, color: "text-base", wrap: true, selectable: true })
                                : ui.text("(empty comment — will be skipped)", { size: 12, color: "text-weaker" }),
                        ],
                    ),
                );
            }
            draftChildren.push(ui.col({ w: "full", gap: 6, maxH: 220, scrollY: true }, rows));
        }
        bodyChildren.push(ui.col({ w: "full", gap: 6 }, draftChildren));
        if (reviewDialog.error) {
            bodyChildren.push(ui.text(reviewDialog.error, { size: 12, color: "status-danger", wrap: true }));
        }

        return ui.col({ key: "ghr-dialog", w: "full", h: "full", minH: 0, fill: "bg-base" }, [
            ui.dialogHeader({ title: `Review pull request #${pr.number}`, description: pr.title }),
            ui.divider(),
            ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, pad: 16, gap: 12 }, bodyChildren),
            ui.divider(),
            ui.row({ w: "full", gap: 8, justify: "end", pad: 16 }, [
                ui.button({
                    text: "Cancel",
                    variant: "ghost",
                    disabled: busy,
                    onPress: view.Handler(() => {
                        Dialog.Close();
                    }),
                }),
                ui.button({
                    key: "ghr-review-submit",
                    text: submitLabel,
                    variant: "contrast",
                    loading: busy,
                    disabled: busy,
                    onPress: view.Handler(() => {
                        void actions.submitReview();
                    }),
                }),
            ]),
        ]);
    }

    return { renderReviewDialog };
}

module.exports = { createDialogRenderer };
