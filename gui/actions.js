// RPC-backed actions and state mutations: refresh/prune of stale UI entries, inline
// comment drafts, thread replies and resolve toggles, conversation comments, the
// review dialog flow, per-file review statuses, and composer/panel navigation.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").PrFile} PrFile */
/** @typedef {import("./types").ReviewThread} ReviewThread */
/** @typedef {import("./types").Draft} Draft */
/** @typedef {import("./types").ReviewDialogState} ReviewDialogState */
/** @typedef {import("./types").StateApi} StateApi */
/** @typedef {import("./types").UiStateApi} UiStateApi */
/** @typedef {import("./types").EditorsApi} EditorsApi */
/** @typedef {import("./types").InteractionApi} InteractionApi */
/** @typedef {import("./types").FileReviewMap} FileReviewMap */
/** @typedef {import("./types").RpcCall} RpcCall */

const format = require("./format");
const fileReview = require("./file-review");
const reviewTab = require("./review-tab");

/**
 * @param {{
 *   state: StateApi,
 *   notify: () => void,
 *   callRpc: RpcCall,
 *   System: { RandomId(): string, Now(): number },
 *   Dialog: DialogService,
 *   Toast: ToastService,
 *   Layout: LayoutService,
 *   Composer: ComposerService,
 *   Menu: MenuService,
 *   changesLive: Live<any>,
 *   fileReviewStore: StoreValue<FileReviewMap>,
 *   editors: EditorsApi,
 *   interaction: InteractionApi,
 *   uiState: UiStateApi,
 *   reviewDialog: ReviewDialogState,
 * }} options
 */
function createActions(options) {
    const state = options.state;
    const notify = options.notify;
    const callRpc = options.callRpc;
    const System = options.System;
    const Dialog = options.Dialog;
    const Toast = options.Toast;
    const Layout = options.Layout;
    const Composer = options.Composer;
    const Menu = options.Menu;
    const changesLive = options.changesLive;
    const fileReviewStore = options.fileReviewStore;
    const editors = options.editors;
    const interaction = options.interaction;
    const uiState = options.uiState;
    const reviewDialog = options.reviewDialog;

    /** @type {{ sessionId: string, path: string } | null} */
    let pendingReviewFocus = null;
    let reviewTabHintShown = false;

    /** @param {Scope} scope @param {string} prompt */
    function askAgent(scope, prompt) {
        const existing = Composer.Text() || "";
        Composer.SetText(existing.trim().length > 0 ? `${existing}\n\n${prompt}` : prompt);
        Composer.Focus();
        Toast.Info("Prompt added to the composer", "Review it and press Enter to send.");
    }

    /** @param {string} sessionId */
    function openPrPanel(sessionId) {
        Layout.OpenPanel("pr", { sessionId });
    }

    // Drops cached UI entries, editor slots and the line selection for data that is no
    // longer part of the loaded review (after every refresh).
    /** @param {Scope} scope */
    function prune(scope) {
        const scopeKey = state.scopeKey(scope);
        const scopePrefix = `${scopeKey}\u0000`;
        const review = state.reviewFor(scope);
        const threadIds = new Set();
        for (const thread of review ? review.threads : []) threadIds.add(thread.id);
        const busyThreadIds = new Set();
        for (const [key, threadEntry] of Array.from(uiState.threadUiById.entries())) {
            if (!key.startsWith(scopePrefix)) continue;
            const threadId = key.slice(scopePrefix.length);
            if (threadEntry.busy != null) {
                busyThreadIds.add(threadId);
                continue;
            }
            if (!threadIds.has(threadId)) uiState.threadUiById.delete(key);
        }
        for (const key of Array.from(editors.replyEditors.keys())) {
            if (!key.startsWith(scopePrefix)) continue;
            const threadId = key.slice(scopePrefix.length);
            if (threadIds.has(threadId) || busyThreadIds.has(threadId)) continue;
            editors.replyEditors.delete(key);
        }

        const draftPrefix = `${scope.serverId}\n${scope.directory}\n`;
        const summaryEntry = state.summaryFor(scope);
        const summaryPr = summaryEntry ? summaryEntry.pr : null;
        if (summaryPr) {
            // Only prune drafts when the active PR is known: a transient summary error
            // must not wipe persisted drafts for the whole scope.
            const activeDraftKey = state.draftKey(scope, summaryPr.number);
            for (const key of state.draftKeys()) {
                if (key === activeDraftKey || !key.startsWith(draftPrefix)) continue;
                state.clearDrafts(key);
            }
            const activeDraftIds = new Set(
                state.draftsFor(activeDraftKey).map((draft) => draft.id),
            );
            for (const key of Array.from(editors.draftEditors.keys())) {
                const separator = key.lastIndexOf("\u0000");
                const prDraftKey = separator === -1 ? key : key.slice(0, separator);
                if (!prDraftKey.startsWith(draftPrefix)) continue;
                if (prDraftKey !== activeDraftKey) {
                    editors.draftEditors.delete(key);
                    continue;
                }
                const draftId = separator === -1 ? "" : key.slice(separator + 1);
                if (!activeDraftIds.has(draftId)) editors.draftEditors.delete(key);
            }
        }

        const paths = new Set((review ? review.files : []).map((file) => file.path));
        for (const key of Array.from(editors.inlineEditors.keys())) {
            if (!key.startsWith(scopePrefix)) continue;
            const rest = key.slice(scopePrefix.length);
            const separator = rest.indexOf("\u0000");
            const filePath = separator === -1 ? rest : rest.slice(0, separator);
            if (paths.has(filePath)) continue;
            editors.inlineEditors.delete(key);
            const current = editors.inline();
            if (current && current.key === key) {
                current.editor.Blur();
                editors.setInline(null);
            }
        }
        interaction.pruneSelection(scopeKey, paths);
    }

    /** @param {Scope} scope */
    function refresh(scope) {
        void state
            .ensureReview(scope, true)
            .then(() => prune(scope))
            .catch(() => {});
    }

    /**
     * @param {Scope} scope
     * @param {string} filePath
     * @param {"LEFT" | "RIGHT"} side
     * @param {number} line
     * @param {number | null} [startLine]
     * @param {"LEFT" | "RIGHT" | null} [startSide]
     */
    function openInlineEditor(scope, filePath, side, line, startLine, startSide) {
        const rangeStart =
            startLine != null && line != null && startLine !== line ? Math.min(startLine, line) : null;
        const rangeEnd = rangeStart != null && startLine != null ? Math.max(startLine, line) : line;
        const normalizedSide = side === "LEFT" ? "LEFT" : "RIGHT";
        const normalizedStartSide =
            rangeStart != null ? (startSide === "LEFT" || startSide === "RIGHT" ? startSide : normalizedSide) : null;
        const key = `${state.scopeKey(scope)}\u0000${filePath}\u0000${normalizedSide}\u0000${rangeEnd}\u0000${rangeStart == null ? "" : rangeStart}`;
        const editor = editors.inlineSlot(key);
        editor.SetText("");
        interaction.clearSelection();
        editors.setInline({
            key,
            scope,
            filePath,
            side: normalizedSide,
            line: rangeEnd,
            startLine: rangeStart,
            startSide: normalizedStartSide,
            editor,
        });
        notify();
        task.defer(() => {
            const current = editors.inline();
            if (current && current.editor === editor) editor.Focus();
        });
    }

    function closeInlineEditor() {
        if (!editors.inline()) return;
        editors.blurInline();
        notify();
    }

    /** @param {Scope} scope @param {PrSummary} pr */
    function submitInlineEditor(scope, pr) {
        const current = editors.inline();
        if (!current) return;
        const body = current.editor.Text().trim();
        if (!body) return;
        const draftKey = state.draftKey(scope, pr.number);
        const draft = {
            id: System.RandomId(),
            path: current.filePath,
            line: current.line,
            side: current.side,
            ...(current.startLine != null
                ? { startLine: current.startLine, startSide: current.startSide || current.side }
                : {}),
            body,
            createdAt: System.Now(),
        };
        editors.ensureDraftEditor(draftKey, draft);
        editors.setInline(null);
        state.addDraft(draftKey, draft);
    }

    /** @param {string} prDraftKey @param {string} id */
    function removeDraft(prDraftKey, id) {
        editors.deleteDraftEditor(prDraftKey, id);
        state.removeDraft(prDraftKey, id);
    }

    /** @param {string} prDraftKey */
    function clearDrafts(prDraftKey) {
        editors.clearDraftEditors(prDraftKey);
        state.clearDrafts(prDraftKey);
    }

    /** @param {any} result @param {string} [fallback] @returns {string} */
    function mutationError(result, fallback) {
        if (result && result.ok === false && result.error) return format.formatPrError(result.error);
        return fallback || "Request failed.";
    }

    /** @param {Scope} scope @param {PrSummary} pr @param {ReviewThread} thread @returns {Promise<void>} */
    async function submitReply(scope, pr, thread) {
        const threadUi = uiState.threadUi(scope, thread);
        const root = thread.comments && thread.comments[0];
        const editor = editors.replyEditorFor(scope, thread.id);
        const body = editor.Text().trim();
        if (!root || !body || threadUi.busy) return;
        threadUi.busy = "reply";
        threadUi.error = null;
        notify();
        try {
            const result = await callRpc(scope, "replyToThread", {
                directory: scope.directory,
                number: pr.number,
                commentId: root.id,
                body,
            });
            if (!result || result.ok !== true) {
                threadUi.error = mutationError(result, "Could not post reply.");
                return;
            }
            editor.SetText("");
            threadUi.replying = false;
            await state.ensureReview(scope, true);
            prune(scope);
        } catch (error) {
            threadUi.error = error instanceof Error ? error.message : String(error);
        } finally {
            threadUi.busy = null;
            notify();
        }
    }

    /** @param {Scope} scope @param {PrSummary} pr @param {ReviewThread} thread @returns {Promise<void>} */
    async function toggleResolved(scope, pr, thread) {
        const threadUi = uiState.threadUi(scope, thread);
        if (threadUi.busy) return;
        threadUi.busy = "resolve";
        threadUi.error = null;
        notify();
        try {
            const nextResolved = !thread.isResolved;
            const result = await callRpc(scope, "resolveThread", {
                directory: scope.directory,
                threadId: thread.id,
                resolved: nextResolved,
            });
            if (!result || result.ok !== true) {
                threadUi.error = mutationError(result, "Could not update thread.");
                return;
            }
            threadUi.expanded = !nextResolved;
            await state.ensureReview(scope, true);
            prune(scope);
        } catch (error) {
            threadUi.error = error instanceof Error ? error.message : String(error);
        } finally {
            threadUi.busy = null;
            notify();
        }
    }

    /** @param {Scope} scope @param {PrSummary} pr @returns {Promise<void>} */
    async function submitConversationComment(scope, pr) {
        const convUi = uiState.conversationUi(scope);
        const body = editors.commentEditor.Text().trim();
        if (!body || convUi.busy) return;
        convUi.busy = true;
        convUi.error = null;
        notify();
        try {
            const result = await callRpc(scope, "addComment", {
                directory: scope.directory,
                number: pr.number,
                body,
            });
            if (!result || result.ok !== true) {
                convUi.error = mutationError(result, "Could not post comment.");
                return;
            }
            editors.commentEditor.SetText("");
            await state.ensureReview(scope, true);
            prune(scope);
        } catch (error) {
            convUi.error = error instanceof Error ? error.message : String(error);
        } finally {
            convUi.busy = false;
            notify();
        }
    }

    /** @param {Scope} scope @param {PrSummary} pr */
    function openReviewDialog(scope, pr) {
        reviewDialog.action = "COMMENT";
        reviewDialog.busy = false;
        reviewDialog.error = null;
        reviewDialog.scope = scope;
        reviewDialog.pr = pr;
        reviewDialog.draftKey = state.draftKey(scope, pr.number);
        editors.summaryEditor.SetText("");
        notify();
        Dialog.Open("review");
    }

    /** @returns {Promise<void>} */
    async function submitReview() {
        if (reviewDialog.busy) return;
        const scope = reviewDialog.scope;
        const pr = reviewDialog.pr;
        const prDraftKey = reviewDialog.draftKey;
        if (!scope || !pr) return;
        const text = editors.summaryEditor.Text().trim();
        const comments = state
            .draftsFor(prDraftKey)
            .map((draft) => ({ ...draft, body: draft.body.trim() }))
            .filter((draft) => draft.body.length > 0);
        if (reviewDialog.action === "COMMENT" && !text && comments.length === 0) {
            reviewDialog.error = "Add a review summary or at least one inline comment before submitting.";
            notify();
            return;
        }
        if (reviewDialog.action === "REQUEST_CHANGES" && !text) {
            reviewDialog.error = "Add a review summary explaining the requested changes.";
            notify();
            return;
        }
        reviewDialog.busy = true;
        reviewDialog.error = null;
        notify();
        try {
            const result = await callRpc(scope, "submitReview", {
                directory: scope.directory,
                number: pr.number,
                commitId: pr.headSha,
                event: reviewDialog.action,
                body: text,
                comments: comments.map((draft) => ({
                    path: draft.path,
                    line: draft.line,
                    side: draft.side,
                    body: draft.body,
                    ...(draft.startLine != null
                        ? { startLine: draft.startLine, startSide: draft.startSide || draft.side }
                        : {}),
                })),
            });
            if (!result || result.ok !== true) {
                reviewDialog.error = mutationError(result, "Could not submit review.");
                return;
            }
            const count = comments.length;
            clearDrafts(prDraftKey);
            await state.ensureReview(scope, true);
            prune(scope);
            Toast.Success(
                `Review submitted on #${pr.number}`,
                count > 0 ? `${count} inline ${count === 1 ? "comment" : "comments"} included.` : undefined,
            );
            reviewDialog.busy = false;
            Dialog.Close();
            notify();
        } catch (error) {
            reviewDialog.error = error instanceof Error ? error.message : String(error);
        } finally {
            reviewDialog.busy = false;
            notify();
        }
    }

    function applyPendingReviewFocus() {
        if (!pendingReviewFocus || changesLive.State() !== "active") return;
        const live = changesLive.Get();
        if (!live) return;
        const target = pendingReviewFocus;
        pendingReviewFocus = null;
        live.focus(target.sessionId, target.path);
    }

    // Opening the built-in Review panel wakes its plugin, which then provides `review.changes`.
    changesLive.Changed.Connect(applyPendingReviewFocus);

    /** @param {string} sessionId @param {PrFile} file */
    function openInReview(sessionId, file) {
        pendingReviewFocus = { sessionId, path: file.path };
        Layout.OpenPanel("review:changes", { sessionId });
        applyPendingReviewFocus();
        // The built-in Review tab defaults to its uncommitted Git changes scope and
        // `review.changes` has no scope setter; tell the user once how to see branch changes.
        if (!reviewTabHintShown) {
            reviewTabHintShown = true;
            Toast.Info(reviewTab.REVIEW_TAB_HINT_TITLE, reviewTab.REVIEW_TAB_HINT_BODY);
        }
    }

    /** @param {Scope} scope @param {string} path */
    function selectFile(scope, path) {
        editors.setInline(null);
        interaction.clearSelection();
        state.setSelectedReviewPath(scope, path);
        const fileUi = uiState.fileUi(scope);
        if (fileUi.mobileList) {
            fileUi.mobileList = false;
            notify();
        }
    }

    // --- File review status ---------------------------------------------------------------------

    /** @param {Scope} scope @param {PrSummary} pr @param {string} path @returns {string | null} */
    function fileStatusFor(scope, pr, path) {
        return fileReview.fileReviewStatusFromMap(
            fileReviewStore.Get(),
            fileReview.fileReviewKey(scope, pr),
            path,
        );
    }

    /** @param {Scope} scope @param {PrSummary} pr @param {string} path @param {string | null} status */
    function setFileStatus(scope, pr, path, status) {
        const current = fileReviewStore.Get() || {};
        const scoped = fileReview.dropOtherFileReviewHeads(current, scope, pr);
        const next = fileReview.updateFileReviewMap(scoped, fileReview.fileReviewKey(scope, pr), path, status);
        if (next !== current) fileReviewStore.Set(next);
        notify();
    }

    /** @param {Scope} scope @param {PrSummary} pr @param {string} path @param {string} anchorKey @returns {Promise<void>} */
    async function openFileStatusMenu(scope, pr, path, anchorKey) {
        const current = fileStatusFor(scope, pr, path);
        /** @type {MenuEntry[]} */
        const items = fileReview.FILE_REVIEW_STATUS_OPTIONS.map((option) => ({
            id: option.value,
            title: option.label,
            icon: fileReview.fileReviewStatusIcon(option.value),
            checked: current === option.value,
        }));
        if (current) items.push({ kind: "separator" }, { id: "clear", title: "Clear status" });
        let picked;
        try {
            picked = await Menu.OpenAsync({ anchorKey, items, label: "File review status" });
        } catch {
            return;
        }
        if (!picked) return;
        if (picked === "clear") {
            setFileStatus(scope, pr, path, null);
            return;
        }
        if (fileReview.normalizeFileReviewStatus(picked)) setFileStatus(scope, pr, path, picked);
    }

    return {
        askAgent,
        openPrPanel,
        prune,
        refresh,
        openInlineEditor,
        closeInlineEditor,
        submitInlineEditor,
        removeDraft,
        clearDrafts,
        submitReply,
        toggleResolved,
        submitConversationComment,
        openReviewDialog,
        submitReview,
        openInReview,
        selectFile,
        fileStatusFor,
        setFileStatus,
        openFileStatusMenu,
    };
}

module.exports = { createActions };
