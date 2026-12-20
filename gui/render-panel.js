// PR panel composition: the empty/loading state, the header + tabs + active tab body,
// and the memoized panel root (one ensureReview per session/scope on first render).

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").PrFile} PrFile */
/** @typedef {import("./types").IssueComment} IssueComment */
/** @typedef {import("./types").PrReview} PrReview */
/** @typedef {import("./types").ReviewThread} ReviewThread */
/** @typedef {import("./types").ReviewEntry} ReviewEntry */
/** @typedef {import("./types").SummaryEntry} SummaryEntry */

const ui = require("@opencode/ui");
const prompts = require("./prompts");

/** @type {PrFile[]} */
const EMPTY_FILES = [];
/** @type {IssueComment[]} */
const EMPTY_COMMENTS = [];
/** @type {PrReview[]} */
const EMPTY_REVIEWS = [];
/** @type {ReviewThread[]} */
const EMPTY_THREADS = [];

/** @param {Record<string, any>} options */
function createPanelRenderer(options) {
    const Sessions = options.Sessions;
    const scopeFor = options.scopeFor;
    const state = options.state;
    const changed = options.changed;
    const changesLive = options.changesLive;
    const fileReviewStore = options.fileReviewStore;
    const I18n = options.I18n;
    const Theme = options.Theme;
    const editors = options.editors;
    const actions = options.actions;
    const renderHeader = options.renderHeader;
    const renderFilesTab = options.renderFilesTab;
    const renderConversationTab = options.renderConversationTab;
    const renderChecksTab = options.renderChecksTab;
    const renderCommitsTab = options.renderCommitsTab;

    const ensuredPanels = new Set();

    /** @param {View} view @param {PanelProps} props @returns {UiNode} */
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
            case "invalid-directory":
                title = "Session directory unavailable";
                icon = "folder";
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
                onPress: view.Handler(() => actions.refresh(scope)),
            }),
        );
        return ui.col({ w: "full", h: "full", center: true, pad: 24, gap: 8, fill: "bg-base" }, children);
    }

    /** @param {View} view @param {Scope} scope @param {PrSummary} pr @param {ReviewEntry | undefined} review @param {string} activeTab @returns {UiNode} */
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
        const items = tabs.map((tab) => {
            const showCount = tab.count > 0 || tab.id === "files";
            /** @type {UiTabItem} */
            const item = { id: tab.id, label: tab.label };
            if (showCount) item.badge = String(tab.count);
            return item;
        });
        return ui.col({ w: "full" }, [
            ui.tabs({
                key: "ghr-tabs",
                w: "full",
                px: 8,
                pt: 4,
                pb: 4,
                items,
                value: activeTab,
                variant: "pill",
                size: "small",
                onChange: view.Handler((event) => {
                    if (typeof event.value === "string" && tabs.some((tab) => tab.id === event.value)) {
                        state.setActiveReviewTab(scope, event.value);
                    }
                }),
            }),
            ui.divider({ key: "ghr-tabs-divider" }),
        ]);
    }

    /** @param {View} view @param {PanelProps} props @returns {UiNode | null} */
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
        const uiEntry = state.reviewUiFor(scope);
        const activeTab = uiEntry.activeTab;
        const localeId = I18n.Locale() ? I18n.Locale().id : "";
        const themeId = Theme.Current() ? Theme.Current().id : "";
        const version = `panel:${changed.Version()}:${props.sessionId}:${scope.serverId}:${scope.directory}:${editors.fileFilter.Version()}:${editors.commentEditor.Version()}${editors.dynamicEditorVersions()}:${changesLive.Generation()}:${localeId}:${themeId}:${props.placement}:${Math.round(props.width)}:${Math.round(props.height)}:${fileReviewStore.Version()}`;

        return view.Memo("gh-review-panel", version, () => {
            const entry = /** @type {SummaryEntry | undefined} */ (state.summaryFor(scope));
            const review = /** @type {ReviewEntry | undefined} */ (state.reviewFor(scope));
            const pr = entry ? entry.pr : null;
            if (!pr) return renderEmptyState(view, props);

            const prDraftKey = state.draftKey(scope, pr.number);
            const draftCount = state.draftsFor(prDraftKey).length;
            const unresolvedCount = (review ? review.threads : EMPTY_THREADS).filter(
                (/** @type {ReviewThread} */ thread) => !thread.isResolved,
            ).length;
            const header = renderHeader(view, scope, pr, entry, review, {
                draftCount,
                onOpenReview: () => actions.openReviewDialog(scope, pr),
                onAskAgent: () => actions.askAgent(scope, prompts.buildReviewPrompt(pr, unresolvedCount)),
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

    return { renderPanel, renderEmptyState };
}

module.exports = { createPanelRenderer };
