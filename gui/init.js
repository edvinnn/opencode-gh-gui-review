// GitHub pull request review panel, composer pill, command, menu row and review dialog.
// Runs in the OpenCode Desktop window half (Psychoscript contract 1.21).

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const format = require("./format");
const prompts = require("./prompts");
const { parsePatch, lineForSide, commentRangeForRows } = require("./diff");
const { createState } = require("./state");
const fileReview = require("./file-review");

const EMPTY_FILES = [];
const EMPTY_THREADS = [];
const EMPTY_COMMENTS = [];
const EMPTY_REVIEWS = [];
const EMPTY_CHECKS = [];
const EMPTY_COMMITS = [];
const AVATAR_COLORS = /** @type {Color[]} */ ([
    "avatar-blue",
    "avatar-cyan",
    "avatar-green",
    "avatar-orange",
    "avatar-pink",
    "avatar-purple",
    "avatar-red",
    "avatar-yellow",
]);

module.exports = plugin.defineWindow((ctx) => {
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Contracts = ctx.GetService("Contracts");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const Toast = ctx.GetService("Toast");
    const System = ctx.GetService("System");
    const Composer = ctx.GetService("Composer");
    const I18n = ctx.GetService("I18n");
    const Theme = ctx.GetService("Theme");
    const Popover = ctx.GetService("Popover");
    const Menu = ctx.GetService("Menu");
    const Store = ctx.GetService("Store");

    const changed = ctx.CreateSignal();
    const changesLive = Contracts.Use("review.changes");
    const fileReviewStore = Store.Value("fileReviewStatuses", {});

    fileReviewStore.Changed.Connect(() => {
        changed.Fire();
    });

    function notify() {
        changed.Fire();
    }

    function scopeFor(sessionId, directory) {
        const session = sessionId ? Sessions.Get(sessionId) : Sessions.Routed();
        return {
            serverId: session && session.serverId ? session.serverId : "",
            directory: directory || (session && session.directory ? session.directory : ""),
        };
    }

    async function callRpc(scope, method, input) {
        const options = { directory: scope.directory };
        if (scope.serverId) options.server = scope.serverId;
        let res;
        try {
            res = await Server.RpcAsync("gh-review", method, input, options);
        } catch (error) {
            throw new Error(error instanceof Error ? error.message : String(error));
        }
        if (!res || !res.ok) {
            const message = res && (res.error || res.text) ? res.error || res.text : `Request failed (${method})`;
            throw new Error(message);
        }
        const body = res.json;
        if (body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, "output")) {
            return body.output;
        }
        return body;
    }

    const state = createState({ rpc: callRpc, notify });
    const ensuredPanels = new Set();

    // Editors are host-owned fields. The first three are fixed; dynamic editors are created on
    // demand for replies, drafts and the inline comment box.
    const fileFilter = ctx.CreateEditor("");
    const commentEditor = ctx.CreateEditor("");
    const summaryEditor = ctx.CreateEditor("");
    const replyEditors = new Map();
    const draftEditors = new Map();
    const inlineEditors = new Map();
    let inlineEditor = null;
    let lineSelection = null;
    let lineDrag = null;
    let suppressPlusClick = false;
    let pendingReviewFocus = null;

    const fileUiByScope = new Map();
    const threadUiById = new Map();
    const conversationUiByScope = new Map();
    const reviewDialog = {
        action: "COMMENT",
        busy: false,
        error: null,
        scope: null,
        pr: null,
        draftKey: "",
    };

    function fileUi(scope) {
        const key = state.scopeKey(scope);
        let current = fileUiByScope.get(key);
        if (!current) {
            current = { showResolved: false, sidebarOpen: true, mobileList: true, wrapLines: false };
            fileUiByScope.set(key, current);
        }
        return current;
    }

    function threadUiKey(scope, threadId) {
        return `${state.scopeKey(scope)}\u0000${threadId}`;
    }

    function threadUi(scope, thread) {
        const key = threadUiKey(scope, thread.id);
        let current = threadUiById.get(key);
        if (!current) {
            current = {
                expanded: !thread.isResolved,
                replying: false,
                busy: null,
                error: null,
            };
            threadUiById.set(key, current);
        }
        return current;
    }

    function conversationUi(scope) {
        const key = state.scopeKey(scope);
        let current = conversationUiByScope.get(key);
        if (!current) {
            current = { busy: false, error: null };
            conversationUiByScope.set(key, current);
        }
        return current;
    }

    function replyEditorKey(scope, threadId) {
        return `${state.scopeKey(scope)}\u0000${threadId}`;
    }

    function replyEditorFor(scope, threadId) {
        const key = replyEditorKey(scope, threadId);
        let editor = replyEditors.get(key);
        if (!editor) {
            editor = ctx.CreateEditor("");
            // Editor slots survive plugin reloads; initial only seeds a brand-new slot.
            editor.SetText("");
            replyEditors.set(key, editor);
        }
        return editor;
    }

    function ensureDraftEditor(prDraftKey, draft) {
        const key = `${prDraftKey}\u0000${draft.id}`;
        let editor = draftEditors.get(key);
        if (!editor) {
            editor = ctx.CreateEditor("");
            draftEditors.set(key, editor);
            // A reused host editor slot can carry text from before a plugin reload.
            editor.SetText(draft.body || "");
            editor.Changed.Connect((text) => {
                state.updateDraft(prDraftKey, draft.id, text);
            });
        }
        return editor;
    }

    function deleteDraftEditor(prDraftKey, id) {
        draftEditors.delete(`${prDraftKey}\u0000${id}`);
    }

    function clearDraftEditors(prDraftKey) {
        const prefix = `${prDraftKey}\u0000`;
        for (const key of Array.from(draftEditors.keys())) {
            if (key.startsWith(prefix)) draftEditors.delete(key);
        }
    }

    function relativeTime(value) {
        if (!value) return "";
        const ms = Date.parse(value);
        if (Number.isNaN(ms)) return "";
        const diff = ms - System.Now();
        const future = diff > 0;
        const abs = Math.abs(diff);
        /** @type {TimeUnit} */
        let unit = "second";
        let unitMs = 1000;
        if (abs >= 365 * 24 * 60 * 60 * 1000) {
            unit = "year";
            unitMs = 365 * 24 * 60 * 60 * 1000;
        } else if (abs >= 30 * 24 * 60 * 60 * 1000) {
            unit = "month";
            unitMs = 30 * 24 * 60 * 60 * 1000;
        } else if (abs >= 24 * 60 * 60 * 1000) {
            unit = "day";
            unitMs = 24 * 60 * 60 * 1000;
        } else if (abs >= 60 * 60 * 1000) {
            unit = "hour";
            unitMs = 60 * 60 * 1000;
        } else if (abs >= 60 * 1000) {
            unit = "minute";
            unitMs = 60 * 1000;
        }
        const amount = Math.max(1, Math.round(abs / unitMs));
        return I18n.RelativeTime(future ? amount : -amount, unit);
    }

    function absoluteTime(value) {
        if (!value) return "";
        const ms = Date.parse(value);
        if (Number.isNaN(ms)) return "";
        return I18n.Date(ms, "dateTime");
    }

    function checkColor(value) {
        switch (value) {
            case "success":
                return "status-success";
            case "failure":
                return "status-danger";
            case "pending":
                return "status-warning";
            default:
                return "text-weak";
        }
    }

    function checkTone(value) {
        switch (value) {
            case "success":
                return "success";
            case "failure":
                return "danger";
            case "pending":
                return "warning";
            default:
                return undefined;
        }
    }

    function fileStatusColor(status) {
        switch (status) {
            case "added":
                return "status-success";
            case "removed":
                return "status-danger";
            case "renamed":
            case "copied":
                return "status-info";
            default:
                return "text-weak";
        }
    }

    function reviewColor(stateValue) {
        switch (stateValue) {
            case "APPROVED":
                return "status-success";
            case "CHANGES_REQUESTED":
                return "status-danger";
            default:
                return "text-weak";
        }
    }

    function reviewIcon(stateValue) {
        switch (stateValue) {
            case "APPROVED":
                return "circle-check";
            case "CHANGES_REQUESTED":
                return "circle-x";
            case "COMMENTED":
                return "comment";
            default:
                return "clock";
        }
    }

    function reviewVerb(stateValue) {
        switch (stateValue) {
            case "APPROVED":
                return "approved these changes";
            case "CHANGES_REQUESTED":
                return "requested changes";
            case "COMMENTED":
                return "reviewed";
            case "DISMISSED":
                return "had their review dismissed";
            default:
                return "submitted a review";
        }
    }

    function dynamicEditorVersions() {
        let out = "";
        if (inlineEditor) out += `:i${inlineEditor.editor.Version()}`;
        for (const editor of draftEditors.values()) out += `:d${editor.Version()}`;
        for (const editor of replyEditors.values()) out += `:r${editor.Version()}`;
        return out;
    }

    function reviewerColor(stateValue) {
        switch (stateValue) {
            case "approved":
                return "status-success";
            case "changes_requested":
                return "status-danger";
            case "requested":
                return "status-warning";
            default:
                return "text-weak";
        }
    }

    function reviewerIcon(stateValue) {
        switch (stateValue) {
            case "approved":
                return "circle-check";
            case "changes_requested":
                return "circle-x";
            case "requested":
                return "clock";
            default:
                return "comment";
        }
    }

    function prStateTone(pr) {
        if (pr.isDraft) return undefined;
        if (pr.state === "open") return "success";
        if (pr.state === "merged") return "accent";
        return "danger";
    }

    function prStateColor(pr) {
        if (pr.isDraft) return "text-weak";
        if (pr.state === "open") return "status-success";
        if (pr.state === "merged") return "status-info";
        return "status-danger";
    }

    function pill(text, tone, icon) {
        const props = { text };
        if (tone) props.tone = tone;
        if (icon) props.icon = icon;
        return ui.pill(props);
    }

    function avatar(name, size) {
        const value = String(name || "ghost");
        let hash = 0;
        for (let index = 0; index < value.length; index++) hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
        const fill = AVATAR_COLORS[hash % AVATAR_COLORS.length];
        return ui.box({ w: size, h: size, radius: size / 2, fill, center: true }, [
            ui.text(format.initials(value), { size: 10, weight: "semibold", color: "avatar-text" }),
        ]);
    }

    function basename(path) {
        const index = path.lastIndexOf("/");
        return index === -1 ? path : path.slice(index + 1);
    }

    function dirname(path) {
        const index = path.lastIndexOf("/");
        return index === -1 ? "" : path.slice(0, index);
    }

    function askAgent(scope, prompt) {
        const existing = Composer.Text() || "";
        Composer.SetText(existing.trim().length > 0 ? `${existing}\n\n${prompt}` : prompt);
        Composer.Focus();
        Toast.Info("Prompt added to the composer", "Review it and press Enter to send.");
    }

    function openPrPanel(sessionId) {
        Layout.OpenPanel("pr", { sessionId });
    }

    // --- Data actions ---------------------------------------------------------------------------

    function prune(scope) {
        const scopeKey = state.scopeKey(scope);
        const scopePrefix = `${scopeKey}\u0000`;
        const review = state.reviewFor(scope);
        const threadIds = new Set();
        for (const thread of review ? review.threads : []) threadIds.add(thread.id);
        const busyThreadIds = new Set();
        for (const [key, uiState] of Array.from(threadUiById.entries())) {
            if (!key.startsWith(scopePrefix)) continue;
            const threadId = key.slice(scopePrefix.length);
            if (uiState.busy != null) {
                busyThreadIds.add(threadId);
                continue;
            }
            if (!threadIds.has(threadId)) threadUiById.delete(key);
        }
        for (const key of Array.from(replyEditors.keys())) {
            if (!key.startsWith(scopePrefix)) continue;
            const threadId = key.slice(scopePrefix.length);
            if (threadIds.has(threadId) || busyThreadIds.has(threadId)) continue;
            replyEditors.delete(key);
        }

        const draftPrefix = `${scope.serverId}\n${scope.directory}\n`;
        const summaryEntry = state.summaryFor(scope);
        const summaryPr = summaryEntry ? summaryEntry.pr : null;
        const activeDraftKey = summaryPr ? state.draftKey(scope, summaryPr.number) : null;
        for (const key of state.draftKeys()) {
            if (key === activeDraftKey || !key.startsWith(draftPrefix)) continue;
            state.clearDrafts(key);
        }
        const activeDraftIds = new Set(
            activeDraftKey ? state.draftsFor(activeDraftKey).map((draft) => draft.id) : [],
        );
        for (const key of Array.from(draftEditors.keys())) {
            const separator = key.lastIndexOf("\u0000");
            const prDraftKey = separator === -1 ? key : key.slice(0, separator);
            if (!prDraftKey.startsWith(draftPrefix)) continue;
            if (prDraftKey !== activeDraftKey) {
                draftEditors.delete(key);
                continue;
            }
            const draftId = separator === -1 ? "" : key.slice(separator + 1);
            if (!activeDraftIds.has(draftId)) draftEditors.delete(key);
        }

        const paths = new Set((review ? review.files : []).map((file) => file.path));
        for (const key of Array.from(inlineEditors.keys())) {
            if (!key.startsWith(scopePrefix)) continue;
            const rest = key.slice(scopePrefix.length);
            const separator = rest.indexOf("\u0000");
            const filePath = separator === -1 ? rest : rest.slice(0, separator);
            if (paths.has(filePath)) continue;
            inlineEditors.delete(key);
            if (inlineEditor && inlineEditor.key === key) {
                inlineEditor.editor.Blur();
                inlineEditor = null;
            }
        }
        if (lineSelection && lineSelection.scopeKey === scopeKey && !paths.has(lineSelection.filePath)) {
            lineSelection = null;
            lineDrag = null;
        }
    }

    function refresh(scope) {
        void state
            .ensureReview(scope, true)
            .then(() => prune(scope))
            .catch(() => {});
    }

    function openInlineEditor(scope, filePath, side, line, startLine, startSide) {
        const rangeStart =
            startLine != null && line != null && startLine !== line ? Math.min(startLine, line) : null;
        const rangeEnd = rangeStart != null ? Math.max(startLine, line) : line;
        const normalizedSide = side === "LEFT" ? "LEFT" : "RIGHT";
        const normalizedStartSide =
            rangeStart != null ? (startSide === "LEFT" || startSide === "RIGHT" ? startSide : normalizedSide) : null;
        const key = `${state.scopeKey(scope)}\u0000${filePath}\u0000${normalizedSide}\u0000${rangeEnd}\u0000${rangeStart == null ? "" : rangeStart}`;
        let editor = inlineEditors.get(key);
        if (!editor) {
            editor = ctx.CreateEditor("");
            inlineEditors.set(key, editor);
        }
        editor.SetText("");
        lineSelection = null;
        lineDrag = null;
        inlineEditor = {
            key,
            scope,
            filePath,
            side: normalizedSide,
            line: rangeEnd,
            startLine: rangeStart,
            startSide: normalizedStartSide,
            editor,
        };
        notify();
        task.defer(() => {
            if (inlineEditor && inlineEditor.editor === editor) editor.Focus();
        });
    }

    function closeInlineEditor() {
        if (inlineEditor) {
            inlineEditor.editor.Blur();
            inlineEditor = null;
            notify();
        }
    }

    function submitInlineEditor(scope, pr) {
        if (!inlineEditor) return;
        const current = inlineEditor;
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
        ensureDraftEditor(draftKey, draft);
        inlineEditor = null;
        state.addDraft(draftKey, draft);
    }

    function removeDraft(prDraftKey, id) {
        deleteDraftEditor(prDraftKey, id);
        state.removeDraft(prDraftKey, id);
    }

    function clearDrafts(prDraftKey) {
        clearDraftEditors(prDraftKey);
        state.clearDrafts(prDraftKey);
    }

    function mutationError(result, fallback) {
        if (result && result.ok === false && result.error) return format.formatPrError(result.error);
        return fallback || "Request failed.";
    }

    async function submitReply(scope, pr, thread) {
        const uiState = threadUi(scope, thread);
        const root = thread.comments && thread.comments[0];
        const editor = replyEditorFor(scope, thread.id);
        const body = editor.Text().trim();
        if (!root || !body || uiState.busy) return;
        uiState.busy = "reply";
        uiState.error = null;
        notify();
        try {
            const result = await callRpc(scope, "replyToThread", {
                directory: scope.directory,
                number: pr.number,
                commentId: root.id,
                body,
            });
            if (!result || result.ok !== true) {
                uiState.error = mutationError(result, "Could not post reply.");
                return;
            }
            editor.SetText("");
            uiState.replying = false;
            await state.ensureReview(scope, true);
            prune(scope);
        } catch (error) {
            uiState.error = error instanceof Error ? error.message : String(error);
        } finally {
            uiState.busy = null;
            notify();
        }
    }

    async function toggleResolved(scope, pr, thread) {
        const uiState = threadUi(scope, thread);
        if (uiState.busy) return;
        uiState.busy = "resolve";
        uiState.error = null;
        notify();
        try {
            const nextResolved = !thread.isResolved;
            const result = await callRpc(scope, "resolveThread", {
                directory: scope.directory,
                threadId: thread.id,
                resolved: nextResolved,
            });
            if (!result || result.ok !== true) {
                uiState.error = mutationError(result, "Could not update thread.");
                return;
            }
            uiState.expanded = !nextResolved;
            await state.ensureReview(scope, true);
            prune(scope);
        } catch (error) {
            uiState.error = error instanceof Error ? error.message : String(error);
        } finally {
            uiState.busy = null;
            notify();
        }
    }

    async function submitConversationComment(scope, pr) {
        const uiState = conversationUi(scope);
        const body = commentEditor.Text().trim();
        if (!body || uiState.busy) return;
        uiState.busy = true;
        uiState.error = null;
        notify();
        try {
            const result = await callRpc(scope, "addComment", {
                directory: scope.directory,
                number: pr.number,
                body,
            });
            if (!result || result.ok !== true) {
                uiState.error = mutationError(result, "Could not post comment.");
                return;
            }
            commentEditor.SetText("");
            await state.ensureReview(scope, true);
            prune(scope);
        } catch (error) {
            uiState.error = error instanceof Error ? error.message : String(error);
        } finally {
            uiState.busy = false;
            notify();
        }
    }

    function openReviewDialog(scope, pr) {
        reviewDialog.action = "COMMENT";
        reviewDialog.busy = false;
        reviewDialog.error = null;
        reviewDialog.scope = scope;
        reviewDialog.pr = pr;
        reviewDialog.draftKey = state.draftKey(scope, pr.number);
        summaryEditor.SetText("");
        notify();
        Dialog.Open("review");
    }

    async function submitReview() {
        if (reviewDialog.busy) return;
        const scope = reviewDialog.scope;
        const pr = reviewDialog.pr;
        const prDraftKey = reviewDialog.draftKey;
        if (!scope || !pr) return;
        const text = summaryEditor.Text().trim();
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

    function openInReview(sessionId, file) {
        pendingReviewFocus = { sessionId, path: file.path };
        Layout.OpenPanel("review:changes", { sessionId });
        applyPendingReviewFocus();
    }

    function selectFile(scope, path) {
        inlineEditor = null;
        lineSelection = null;
        lineDrag = null;
        state.setSelectedReviewPath(scope, path);
        const uiState = fileUi(scope);
        if (uiState.mobileList) {
            uiState.mobileList = false;
            notify();
        }
    }

    // --- File review status and inline comment counters ------------------------------------------

    function fileStatusFor(scope, pr, path) {
        return fileReview.fileReviewStatusFromMap(
            fileReviewStore.Get(),
            fileReview.fileReviewKey(scope, pr),
            path,
        );
    }

    function setFileStatus(scope, pr, path, status) {
        const current = fileReviewStore.Get() || {};
        const scoped = fileReview.dropOtherFileReviewHeads(current, scope, pr);
        const next = fileReview.updateFileReviewMap(scoped, fileReview.fileReviewKey(scope, pr), path, status);
        if (next !== current) fileReviewStore.Set(next);
        notify();
    }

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

    // --- UI helpers -----------------------------------------------------------------------------

    function renderErrorBlock(view, error, onRetry) {
        const children = [
            ui.row({ w: "full", gap: 6, align: "center" }, [
                ui.icon("circle-exclamation", { size: 16, color: "status-danger" }),
                ui.text(error.message, { size: 12, color: "text-strong", wrap: true, grow: 1 }),
            ]),
        ];
        if (error.hint) children.push(ui.text(error.hint, { size: 12, color: "text-weak", wrap: true }));
        children.push(
            ui.row({ w: "full" }, [
                ui.button({
                    text: "Retry",
                    icon: "refresh",
                    size: "small",
                    variant: "neutral",
                    onPress: view.Handler(onRetry),
                }),
            ]),
        );
        return ui.col(
            {
                key: "ghr-error-card",
                w: "full",
                fill: "surface-1",
                border: "border-weak",
                borderWidth: 1,
                radius: 6,
                pad: 10,
                gap: 6,
            },
            children,
        );
    }

    function renderEmptyState(view, props) {
        const scope = scopeFor(props.sessionId, props.directory);
        const entry = state.summaryFor(scope);
        const error = entry && entry.error ? entry.error : null;
        if (!error) {
            return ui.col({ w: "full", h: "full", center: true, gap: 8, fill: "bg-base" }, [
                ui.loader({ size: 20 }),
                ui.text("Loading pull request…", { size: 12, color: "text-weak" }),
            ]);
        }
        let title = "Couldn't load pull request";
        let icon = "circle-exclamation";
        switch (error.code) {
            case "no-pr":
                title = "No pull request for this branch";
                icon = "github";
                break;
            case "gh-missing":
                title = "GitHub CLI (gh) not found";
                icon = "terminal";
                break;
            case "unauthenticated":
                title = "GitHub CLI is not signed in";
                icon = "github";
                break;
            case "not-git":
                title = "Not a git repository";
                icon = "branch";
                break;
            case "not-found":
                title = "Pull request not found";
                icon = "github";
                break;
            case "timeout":
                title = "GitHub CLI timed out";
                icon = "clock";
                break;
        }
        const children = [
            ui.icon(icon, { size: 28, color: "icon-weak" }),
            ui.text(title, { size: 14, weight: "semibold", color: "text-strong" }),
        ];
        if (error.message) children.push(ui.text(error.message, { size: 12, color: "text-weak", wrap: true }));
        if (error.hint) children.push(ui.text(error.hint, { size: 11, color: "text-weaker", wrap: true }));
        children.push(
            ui.text(`Session directory: ${scope.directory}`, {
                size: 11,
                color: "text-weaker",
                wrap: true,
                help: scope.directory,
            }),
        );
        children.push(
            ui.button({
                text: "Refresh",
                icon: "refresh",
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => refresh(scope)),
            }),
        );
        return ui.col({ w: "full", h: "full", center: true, pad: 24, gap: 8, fill: "bg-base" }, children);
    }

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

    function renderTabs(view, scope, pr, review, activeTab) {
        const files = review ? review.files : EMPTY_FILES;
        const comments = review ? review.comments : EMPTY_COMMENTS;
        const reviews = review ? review.reviews : EMPTY_REVIEWS;
        const tabs = [
            { id: "files", label: "Files", count: files.length },
            { id: "conversation", label: "Conversation", count: comments.length + reviews.length },
            { id: "checks", label: "Checks", count: pr.checks.length },
            { id: "commits", label: "Commits", count: pr.commits.length },
        ];
        const buttons = tabs.map((tab) => {
            const active = activeTab === tab.id;
            const showCount = tab.count > 0 || tab.id === "files";
            return ui.button({
                key: `ghr-tab-${tab.id}`,
                text: showCount ? `${tab.label} ${tab.count}` : tab.label,
                size: "small",
                variant: active ? "neutral" : "ghost",
                onPress: view.Handler(() => state.setActiveReviewTab(scope, tab.id)),
            });
        });
        return ui.col({ w: "full" }, [
            ui.row({ w: "full", gap: 2, px: 8, align: "center", wrap: false }, buttons),
            ui.divider(),
        ]);
    }

    // --- Files tab ------------------------------------------------------------------------------

    function anchorForRow(row) {
        if (row.kind === "del" && row.oldLine != null) return { side: "LEFT", line: row.oldLine };
        if (row.newLine != null) return { side: "RIGHT", line: row.newLine };
        if (row.oldLine != null) return { side: "LEFT", line: row.oldLine };
        return null;
    }

    function renderThreadCard(view, scope, pr, thread) {
        const uiState = threadUi(scope, thread);
        const root = thread.comments && thread.comments[0];
        const commentCount = thread.comments ? thread.comments.length : 0;

        if (thread.isResolved && !uiState.expanded) {
            return ui.row(
                {
                    key: `thread-${thread.id}`,
                    w: "full",
                    gap: 6,
                    align: "center",
                    pad: 6,
                    fill: "surface-1",
                    border: "border-weak",
                    borderWidth: 1,
                    radius: 6,
                },
                [
                    ui.icon("check", { size: 14, color: "status-success" }),
                    ui.text(`Resolved thread · ${commentCount} ${commentCount === 1 ? "comment" : "comments"}`, {
                        size: 12,
                        color: "text-weak",
                        truncate: true,
                        shrink: true,
                    }),
                    ui.text(`@${root && root.author ? root.author.login : "ghost"}`, { size: 12, color: "text-weak" }),
                    ui.spacer(),
                    ui.button({
                        text: "Show",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => {
                            uiState.expanded = true;
                            notify();
                        }),
                    }),
                ],
            );
        }

        const children = [];
        const headChildren = [
            ui.icon(thread.isResolved ? "check" : "comment", {
                size: 14,
                color: thread.isResolved ? "status-success" : "icon-weak",
            }),
            ui.text(thread.isResolved ? "Resolved" : "Unresolved", { size: 12, weight: "medium", color: "text-strong" }),
        ];
        if (thread.isOutdated) headChildren.push(pill("Outdated", undefined));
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
        if (thread.isResolved) {
            headChildren.push(
                ui.iconButton({
                    key: `thread-collapse-${thread.id}`,
                    icon: "chevron-down",
                    label: "Collapse thread",
                    help: "Collapse",
                    size: "small",
                    variant: "ghost",
                    onPress: view.Handler(() => {
                        uiState.expanded = false;
                        notify();
                    }),
                }),
            );
        }
        children.push(ui.row({ w: "full", gap: 6, align: "center" }, headChildren));

        const comments = thread.comments || [];
        for (let index = 0; index < comments.length; index++) {
            const comment = comments[index];
            const author = comment.author ? comment.author.login : "ghost";
            const display = comment.author && comment.author.name ? comment.author.name : author;
            const commentHeadChildren = [
                ui.text(`@${author}`, { size: 12, weight: "medium", color: "text-strong" }),
                ui.text(relativeTime(comment.createdAt), {
                    size: 11,
                    color: "text-weaker",
                    help: absoluteTime(comment.createdAt),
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

        if (uiState.error) {
            children.push(ui.text(uiState.error, { size: 12, color: "status-danger", wrap: true }));
        }

        if (uiState.replying) {
            const editor = replyEditorFor(scope, thread.id);
            children.push(
                ui.col({ w: "full", gap: 6 }, [
                    ui.field({
                        key: `thread-reply-${thread.id}`,
                        editor,
                        multiline: true,
                        placeholder: "Write a reply…",
                        disabled: uiState.busy != null,
                        onSubmit: view.Handler(() => {
                            void submitReply(scope, pr, thread);
                        }),
                    }),
                    ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                        ui.button({
                            text: "Send reply",
                            size: "small",
                            variant: "contrast",
                            loading: uiState.busy === "reply",
                            disabled: uiState.busy != null,
                            onPress: view.Handler(() => {
                                void submitReply(scope, pr, thread);
                            }),
                        }),
                        ui.button({
                            text: "Cancel",
                            size: "small",
                            variant: "ghost",
                            disabled: uiState.busy != null,
                            onPress: view.Handler(() => {
                                uiState.replying = false;
                                uiState.error = null;
                                notify();
                            }),
                        }),
                        ui.text("Ctrl/⌘ + Enter to send", { size: 11, color: "text-weaker" }),
                    ]),
                ]),
            );
        }

        children.push(
            ui.row({ w: "full", gap: 4, wrap: true }, [
                ui.button({
                    text: "Reply",
                    icon: "comment",
                    size: "small",
                    variant: "ghost",
                    disabled: !root || uiState.busy != null,
                    onPress: view.Handler(() => {
                        if (!uiState.replying) replyEditorFor(scope, thread.id);
                        uiState.replying = !uiState.replying;
                        uiState.error = null;
                        notify();
                    }),
                }),
                ui.button({
                    text: thread.isResolved ? "Unresolve" : "Resolve",
                    icon: thread.isResolved ? "arrow-undo-down" : "check",
                    size: "small",
                    variant: "ghost",
                    loading: uiState.busy === "resolve",
                    disabled: uiState.busy != null,
                    onPress: view.Handler(() => {
                        void toggleResolved(scope, pr, thread);
                    }),
                }),
                ui.button({
                    text: "Ask agent",
                    icon: "prompt",
                    size: "small",
                    variant: "ghost",
                    onPress: view.Handler(() => askAgent(scope, prompts.buildThreadPrompt(pr, thread))),
                }),
            ]),
        );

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

    function renderDraftCard(view, prDraftKey, draft) {
        const editor = ensureDraftEditor(prDraftKey, draft);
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
                        onPress: view.Handler(() => removeDraft(prDraftKey, draft.id)),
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

    function renderInlineEditor(view, scope, pr) {
        if (!inlineEditor) return null;
        const current = inlineEditor;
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
                    onSubmit: view.Handler(() => submitInlineEditor(scope, pr)),
                }),
                ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                    ui.button({
                        text: "Add to review",
                        size: "small",
                        variant: "contrast",
                        onPress: view.Handler(() => submitInlineEditor(scope, pr)),
                    }),
                    ui.button({
                        text: "Cancel",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => closeInlineEditor()),
                    }),
                    ui.text("Ctrl/⌘ + Enter to add", { size: 11, color: "text-weaker" }),
                ]),
            ],
        );
    }

    const DIFF_ROW_HEIGHT = 18;

    function selectionForFile(scope, filePath) {
        if (!lineSelection) return null;
        if (lineSelection.scopeKey !== state.scopeKey(scope)) return null;
        if (lineSelection.filePath !== filePath) return null;
        return lineSelection;
    }

    function buildLineSelection(drag, targetIndex) {
        const clamped = Math.max(drag.hunkStart, Math.min(drag.hunkEnd, targetIndex));
        const range = commentRangeForRows(drag.rows, drag.anchorIndex, clamped, drag.side);
        if (!range) return null;
        return {
            scopeKey: drag.scopeKey,
            filePath: drag.filePath,
            side: drag.side,
            startLine: range.startLine,
            line: range.line,
            anchorIndex: drag.anchorIndex,
            targetIndex: clamped,
            dragging: true,
        };
    }

    function beginLineDrag(scope, file, side, index, rows, hunkStart, hunkEnd) {
        const drag = {
            scopeKey: state.scopeKey(scope),
            filePath: file.path,
            side,
            anchorIndex: index,
            targetIndex: index,
            rows,
            hunkStart,
            hunkEnd,
            usedHover: false,
            moved: false,
        };
        lineDrag = drag;
        lineSelection = buildLineSelection(drag, index);
        // Deliberately quiet on pointer down so the host keeps the drag target stable.
    }

    function updateLineDragTarget(drag, targetIndex, fromHover) {
        if (!drag || lineDrag !== drag) return;
        if (fromHover) drag.usedHover = true;
        const clamped = Math.max(drag.hunkStart, Math.min(drag.hunkEnd, targetIndex));
        const moved = clamped !== drag.anchorIndex;
        if (clamped === drag.targetIndex && moved === drag.moved) return;
        drag.targetIndex = clamped;
        drag.moved = moved;
        const next = buildLineSelection(drag, clamped);
        if (!next) return;
        lineSelection = next;
        notify();
    }

    function handleLineDrag(scope, file, side, index, rows, hunkStart, hunkEnd, event) {
        const scopeKey = state.scopeKey(scope);
        if (event.phase === "down") {
            beginLineDrag(scope, file, side, index, rows, hunkStart, hunkEnd);
            return;
        }
        const drag = lineDrag;
        if (!drag || drag.scopeKey !== scopeKey || drag.filePath !== file.path || drag.side !== side) return;
        if (event.phase === "move") {
            if (drag.usedHover) return;
            const deltaRows = Math.round((typeof event.dy === "number" ? event.dy : 0) / DIFF_ROW_HEIGHT);
            updateLineDragTarget(drag, drag.anchorIndex + deltaRows, false);
            return;
        }
        if (event.phase !== "up") return;
        lineDrag = null;
        if (event.cancelled || !drag.moved) {
            lineSelection = null;
        } else {
            const next = buildLineSelection(drag, drag.targetIndex);
            lineSelection = next ? { ...next, dragging: false } : null;
            suppressPlusClick = true;
            task.defer(() => {
                suppressPlusClick = false;
            });
        }
        notify();
    }

    function handleRowHover(scope, filePath, index) {
        const drag = lineDrag;
        if (!drag) return;
        if (drag.scopeKey !== state.scopeKey(scope) || drag.filePath !== filePath) return;
        updateLineDragTarget(drag, index, true);
    }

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
                    }),
                    ui.spacer(),
                    ui.button({
                        key: "ghr-line-selection-add",
                        text: "Add review comment",
                        icon: "plus",
                        size: "small",
                        variant: "contrast",
                        onPress: view.Handler(() => {
                            openInlineEditor(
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
                            lineSelection = null;
                            notify();
                        }),
                    }),
                ]),
            ],
        );
    }

    function renderDiffContent(view, scope, sessionId, pr, file, threads, prDraftKey, showResolved, diffPaneWidth, wrapLines) {
        const hunks = parsePatch(file.patch);
        // In unwrapped mode hunks are as wide as the longest code line (the pane scrolls
        // horizontally), so cap inline review cards to the visible pane width instead of
        // stretching them to the hunk.
        const attachmentMaxW = Math.max(200, Math.min(860, diffPaneWidth));
        const outdatedMaxW = Math.max(200, Math.min(784, diffPaneWidth));
        const anchors = new Set();
        const rowObjects = [];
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
        const selection = selectionForFile(scope, file.path);
        const selectionStart = selection ? (selection.startLine != null ? selection.startLine : selection.line) : null;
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
        const fileDrafts = state.draftsFor(prDraftKey).filter((draft) => draft.path === file.path);
        const draftIndex = new Map();
        for (const draft of fileDrafts) {
            const key = `${draft.side}:${draft.line}`;
            const list = draftIndex.get(key) || [];
            list.push(draft);
            draftIndex.set(key, list);
        }
        const visible = (thread) => showResolved || !thread.isResolved;
        const threadsAt = (key) => (key ? (inlineThreads.get(key) || []).filter(visible) : []);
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
                        ui.text(hunk.section, { size: 11, color: "text-weaker", truncate: true, shrink: true }),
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
                            if (event.entered) handleRowHover(scope, file.path, currentIndex);
                        }),
                    };
                    if (rowSelected) rowProps.fill = "surface-selected";
                    else if (fill) rowProps.fill = fill;
                    const startAnchorDrag = (event) => {
                        if (anchor == null) return;
                        handleLineDrag(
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
                                              if (suppressPlusClick || (lineDrag && lineDrag.moved)) return;
                                              openInlineEditor(scope, file.path, anchor.side, anchor.line);
                                          }),
                                          onDrag: view.Handler(startAnchorDrag),
                                      },
                                      [ui.icon("plus", { size: 14, color: "icon-base" })],
                                  ),
                              ])
                            : null;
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
                    const editorHere =
                        inlineEditor != null &&
                        inlineEditor.scope.serverId === scope.serverId &&
                        inlineEditor.scope.directory === scope.directory &&
                        inlineEditor.filePath === file.path &&
                        ((inlineEditor.side === "RIGHT" && inlineEditor.line === row.newLine) ||
                            (inlineEditor.side === "LEFT" && inlineEditor.line === row.oldLine));
                    if (editorHere) {
                        const inline = renderInlineEditor(view, scope, pr);
                        if (inline) attachments.push(inline);
                    }
                    if (attachments.length > 0) {
                        hunkChildren.push(
                            ui.col(
                                {
                                    key: `row-attachments-${hunkIndex}-${rowIndex}`,
                                    w: "full",
                                    maxW: attachmentMaxW,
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
            const outdatedChildren = [
                ui.row({ gap: 6, align: "center" }, [
                    ui.icon("clock", { size: 14, color: "icon-weak" }),
                    ui.text(`Outdated threads (${outdatedVisible.length})`, { size: 12, weight: "medium", color: "text-weak" }),
                ]),
            ];
            for (const thread of outdatedVisible) outdatedChildren.push(renderThreadCard(view, scope, pr, thread));
            children.push(ui.col({ key: "ghr-outdated", w: outdatedMaxW, pad: 12, gap: 6 }, outdatedChildren));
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

    function renderFilesTab(view, props, scope, pr, review) {
        const files = review ? review.files : EMPTY_FILES;
        const threads = review ? review.threads : EMPTY_THREADS;
        const uiState = state.reviewUiFor(scope);
        const viewState = fileUi(scope);
        const loading = review ? review.loading : true;
        const loaded = review ? review.loaded : false;
        const filesError = review ? review.filesError : null;
        const threadsError = review ? review.threadsError : null;
        const mobile = props.placement === "mobile";
        const query = fileFilter.Text().trim().toLowerCase();
        const filtered = query ? files.filter((file) => file.path.toLowerCase().includes(query)) : files;
        const current =
            (uiState.selectedPath ? files.find((file) => file.path === uiState.selectedPath) : null) || files[0] || null;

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
        const sidebarVisible = mobile ? viewState.mobileList : viewState.sidebarOpen;

        const rootChildren = [];
        if (sidebarVisible) {
            const sidebarChildren = [
                ui.row({ w: "full", pad: 8, gap: 6, align: "center" }, [
                    ui.field({
                        key: "ghr-file-filter",
                        editor: fileFilter,
                        placeholder: "Filter files…",
                        icon: "search",
                        grow: 1,
                        size: "small",
                    }),
                ]),
                ui.divider(),
            ];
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
                    const status = fileStatusFor(scope, pr, file.path);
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
                                    void openFileStatusMenu(scope, pr, file.path, `file-status-${file.path}`);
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
                            onPress: view.Handler(() => selectFile(scope, file.path)),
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
                        renderErrorBlock(view, filesError, () => refresh(scope)),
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
                    text: "Open in Review tab",
                    icon: "review",
                    size: "small",
                    variant: "ghost",
                    disabled: current.status === "removed",
                    onPress: view.Handler(() => openInReview(props.sessionId, current)),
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
                                onPress: view.Handler(() => refresh(scope)),
                            }),
                        ],
                    ),
                );
            }
            const diffPaneWidth = Math.max(0, props.width - (!mobile && sidebarVisible ? 257 : 0));
            const diffVersion = `${scope.serverId}:${scope.directory}:${current.path}:${current.patch}:${changed.Version()}:${prDraftKey}:${draftCount}:${viewState.showResolved}:${Math.round(diffPaneWidth)}:${viewState.wrapLines ? 1 : 0}${dynamicEditorVersions()}`;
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

    // --- Conversation tab -----------------------------------------------------------------------

    function renderConversationTab(view, scope, pr, review) {
        const comments = review ? review.comments : EMPTY_COMMENTS;
        const reviews = review ? review.reviews : EMPTY_REVIEWS;
        const loading = review ? review.loading : true;
        const error = review ? review.conversationError : null;
        const uiState = conversationUi(scope);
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
                        ui.text(relativeTime(pr.createdAt), {
                            size: 11,
                            color: "text-weaker",
                            help: absoluteTime(pr.createdAt),
                        }),
                    ]),
                    pr.author && pr.author.name
                        ? ui.text(pr.author.name, { size: 11, color: "text-weak" })
                        : null,
                ]),
            ];
            const decision = format.reviewDecisionLabel(pr.reviewDecision);
            if (decision) descriptionHeadChildren.push(pill(decision, undefined));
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
                            ui.text(relativeTime(comment.createdAt), {
                                size: 11,
                                color: "text-weaker",
                                help: absoluteTime(comment.createdAt),
                            }),
                        ]),
                    ];
                    if (isAuthor) commentHeadChildren.push(pill("Author", undefined));
                    if (comment.association && comment.association !== "NONE") {
                        commentHeadChildren.push(pill(String(comment.association).toLowerCase(), undefined));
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
                                    askAgent(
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
                                ? ui.text(relativeTime(item.submittedAt), {
                                      size: 11,
                                      color: "text-weaker",
                                      help: absoluteTime(item.submittedAt),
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
                    editor: commentEditor,
                    multiline: true,
                    placeholder: "Leave a comment on this pull request…",
                    disabled: uiState.busy,
                    onSubmit: view.Handler(() => {
                        void submitConversationComment(scope, pr);
                    }),
                }),
            ];
            if (uiState.error) {
                newCommentChildren.push(ui.text(uiState.error, { size: 12, color: "status-danger", wrap: true }));
            }
            newCommentChildren.push(
                ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                    ui.button({
                        text: "Comment",
                        icon: "comment",
                        size: "small",
                        variant: "contrast",
                        loading: uiState.busy,
                        disabled: uiState.busy,
                        onPress: view.Handler(() => {
                            void submitConversationComment(scope, pr);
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

    // --- Checks / Commits tabs -------------------------------------------------------------------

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
                onPress: clickable ? view.Handler(() => System.OpenExternal(check.url)) : undefined,
            };
            children.push(ui.row(props, rowChildren));
        }
        return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, pad: 12, gap: 8 }, children);
    }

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
                    onPress: clickable ? view.Handler(() => System.OpenExternal(commit.url)) : undefined,
                },
                [
                    ui.text(format.shortSha(commit.oid), { size: 11, mono: true, color: "text-weak", tabular: true, w: 56 }),
                    ui.col({ grow: 1, minW: 0, gap: 2 }, [
                        ui.text(commit.headline || "(no message)", { size: 12, weight: "medium", color: "text-strong", wrap: true }),
                        bodyLine ? ui.text(bodyLine, { size: 11, color: "text-weak", truncate: true }) : null,
                        ui.row({ gap: 6, align: "center", wrap: true }, [
                            ui.text(`@${commit.author}`, { size: 11, color: "text-weaker" }),
                            ui.text(relativeTime(commit.date), {
                                size: 11,
                                color: "text-weaker",
                                help: absoluteTime(commit.date),
                            }),
                        ]),
                    ]),
                    clickable ? ui.icon("arrow-up-right", { size: 14, color: "icon-weak" }) : null,
                ],
            );
        });
        return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, pad: 12, gap: 6 }, rows);
    }

    // --- Panel ----------------------------------------------------------------------------------

    function renderPanel(view, props) {
        const session = Sessions.Get(props.sessionId);
        const scope = scopeFor(props.sessionId, props.directory);
        const panelKey = `${props.sessionId}\n${scope.serverId}\n${scope.directory}`;
        if (!ensuredPanels.has(panelKey)) {
            ensuredPanels.add(panelKey);
            task.defer(() => {
                void state.ensureReview(scope, false).catch(() => {});
            });
        }
        const uiState = state.reviewUiFor(scope);
        const activeTab = uiState.activeTab;
        const localeId = I18n.Locale() ? I18n.Locale().id : "";
        const themeId = Theme.Current() ? Theme.Current().id : "";
        const version = `panel:${changed.Version()}:${props.sessionId}:${scope.serverId}:${scope.directory}:${fileFilter.Version()}:${commentEditor.Version()}${dynamicEditorVersions()}:${changesLive.Generation()}:${localeId}:${themeId}:${props.placement}:${Math.round(props.width)}:${Math.round(props.height)}:${fileReviewStore.Version()}`;

        return view.Memo("gh-review-panel", version, () => {
            const entry = state.summaryFor(scope);
            const review = state.reviewFor(scope);
            const pr = entry ? entry.pr : null;
            if (!pr) return renderEmptyState(view, props);

            const prDraftKey = state.draftKey(scope, pr.number);
            const draftCount = state.draftsFor(prDraftKey).length;
            const unresolvedCount = (review ? review.threads : EMPTY_THREADS).filter((thread) => !thread.isResolved).length;
            const header = renderHeader(view, scope, pr, entry, review, {
                draftCount,
                onOpenReview: () => openReviewDialog(scope, pr),
                onAskAgent: () => askAgent(scope, prompts.buildReviewPrompt(pr, unresolvedCount)),
            });
            const tabs = renderTabs(view, scope, pr, review, activeTab);
            let body;
            if (activeTab === "conversation") {
                body = renderConversationTab(view, scope, pr, review);
            } else if (activeTab === "checks") {
                body = renderChecksTab(view, pr);
            } else if (activeTab === "commits") {
                body = renderCommitsTab(view, pr);
            } else {
                body = renderFilesTab(view, props, scope, pr, review);
            }
            return ui.col({ key: "ghr-root", w: "full", h: "full", minW: 0, minH: 0, fill: "bg-base" }, [
                ...header,
                tabs,
                body,
            ]);
        });
    }

    // --- Review dialog --------------------------------------------------------------------------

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
                    editor: summaryEditor,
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
                                    onPress: view.Handler(() => removeDraft(prDraftKey, draft.id)),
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
                        void submitReview();
                    }),
                }),
            ]),
        ]);
    }

    // --- Contributions --------------------------------------------------------------------------

    ctx.AddDialog({
        id: "review",
        title: "Review pull request",
        size: "large",
        onDismiss: () => {
            if (!reviewDialog.busy) reviewDialog.error = null;
        },
        render: (view) =>
            view.Memo(
                "gh-review-dialog",
                `${changed.Version()}:${summaryEditor.Version()}:${reviewDialog.action}:${reviewDialog.busy}:${reviewDialog.error || ""}:${state
                    .draftsFor(reviewDialog.draftKey)
                    .map((draft) => `${draft.id}:${draft.body}`)
                    .join(",")}`,
                () => renderReviewDialog(view),
            ),
    });

    ctx.AddPanel({
        id: "pr",
        title: "Pull request",
        icon: "github",
        order: 25,
        wide: true,
        launcher: false,
        mobile: {
            title: "Pull request",
            order: 25,
            kind: "tab",
            icon: "github",
        },
        tabTitle: (sessionId) => {
            const scope = scopeFor(sessionId, "");
            const entry = state.summaryFor(scope);
            const pr = entry ? entry.pr : null;
            if (!entry && !state.isSummaryInflight(scope)) {
                task.defer(() => state.scheduleSummary(scope));
            }
            return pr ? `#${pr.number}` : "PR";
        },
        render: renderPanel,
    });

    ctx.AddCommand({
        id: "open",
        title: "Open pull request review",
        description: "Review the pull request of the current branch with GitHub context",
        keywords: "github gh pr pull request review",
        group: "GitHub",
        section: "session",
        bind: "mod+alt+p",
        slash: { name: "pr" },
        requiresSession: true,
        run: () => {
            const session = Sessions.Routed();
            if (!session) return false;
            openPrPanel(session.id);
        },
    });

    ctx.AddMenuItem({
        menu: "session.panel",
        id: "open",
        title: "Pull request",
        icon: "github",
        order: 20,
        keybind: "gh-review.open",
        when: (sessionId) => Boolean(Sessions.Get(sessionId)),
        opened: (sessionId) => Layout.PanelState("pr", sessionId) !== "closed",
        run: (sessionId) => {
            const routed = Sessions.Routed();
            const target = sessionId || (routed ? routed.id : null);
            if (target) openPrPanel(target);
        },
    });

    function scheduleSummaryForSession(session) {
        if (!session || !session.directory) return;
        // The summary cache is keyed by directory, not branch or session, so revalidate when the
        // routed session changes instead of trusting a PR fetched for another branch.
        state.scheduleSummary({ serverId: session.serverId || "", directory: session.directory }, true);
    }

    Sessions.RoutedChanged.Connect((session) => {
        if (session) scheduleSummaryForSession(session);
        else notify();
    });
    task.defer(() => scheduleSummaryForSession(Sessions.Routed()));

    ctx.AddComposerPill({
        id: "pr",
        order: 20,
        show: (props) => {
            const scope = scopeFor(props.sessionId, props.directory);
            const entry = state.summaryFor(scope);
            if (!entry) {
                if (!state.isSummaryInflight(scope)) task.defer(() => state.scheduleSummary(scope));
                return null;
            }
            const pr = entry.pr;
            if (!pr) return null;
            const checks = format.summarizeChecks(pr.checks);
            let tone;
            if (checks.failing > 0) tone = "danger";
            else if (checks.pending > 0) tone = "warning";
            else if (pr.state === "open" && !pr.isDraft) tone = "success";
            const view = {
                icon: "github",
                label: `#${pr.number} ${pr.title}`,
                title: `Pull request #${pr.number}: ${pr.title}`,
            };
            if (tone) view.tone = tone;
            return view;
        },
        renderMenu: (view, props) => {
            const scope = scopeFor(props.sessionId, props.directory);
            const entry = state.summaryFor(scope);
            const pr = entry ? entry.pr : null;
            return view.Memo(
                `gh-review-pill-menu-${props.sessionId}`,
                `${changed.Version()}:${pr ? pr.number : 0}:${pr ? pr.url : ""}`,
                () => {
                    if (!pr) return null;
                    const checks = format.summarizeChecks(pr.checks);
                    return ui.col({ key: "gh-review-pill-menu", w: "full", gap: 4, pad: 4 }, [
                        ui.text(`#${pr.number} ${pr.title}`, {
                            size: 12,
                            weight: "medium",
                            color: "text-strong",
                            wrap: true,
                        }),
                        ui.text(`${pr.headRefName} → ${pr.baseRefName}${pr.checks.length > 0 ? ` · ${checks.label}` : ""}`, {
                            size: 11,
                            color: "text-weaker",
                            wrap: true,
                        }),
                        ui.divider(),
                        ui.button({
                            key: "gh-review-pill-open",
                            text: "Open pull request review",
                            icon: "github",
                            w: "full",
                            size: "small",
                            variant: "ghost",
                            onPress: view.Handler(() => {
                                Popover.Close();
                                openPrPanel(props.sessionId);
                            }),
                        }),
                        ui.button({
                            key: "gh-review-pill-github",
                            text: "Open on GitHub",
                            icon: "arrow-up-right",
                            w: "full",
                            size: "small",
                            variant: "ghost",
                            onPress: view.Handler(() => {
                                Popover.Close();
                                System.OpenExternal(pr.url);
                            }),
                        }),
                    ]);
                },
            );
        },
    });
});
