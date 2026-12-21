// GitHub pull request review panel, composer pill, command, menu row and review dialog.
// Runs in the OpenCode Desktop window half (Psychoscript contract 1.22).
//
// This file is the composition root: it acquires the host services, builds the shared
// state/editors/interaction/actions wiring, creates the renderers and registers the
// plugin contributions. The render and action logic lives in the sibling modules.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

/** @typedef {import("./types").Scope} Scope */

const format = require("./format");
const prompts = require("./prompts");
const { createState } = require("./state");
const { createUiState } = require("./ui-state");
const { createEditors } = require("./editors");
const { createInteraction } = require("./interaction");
const { createActions } = require("./actions");
const { createDraftStorage } = require("./draft-storage");
const { createTimeFormatter } = require("./format-ui");
const { createHeaderRenderer } = require("./render-header");
const { createDiffRenderer } = require("./render-diff");
const { createFilesRenderer } = require("./render-files");
const { createConversationRenderer } = require("./render-conversation");
const { createChecksRenderer } = require("./render-checks-commits");
const { createDialogRenderer } = require("./render-dialog");
const { createPanelRenderer } = require("./render-panel");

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
    const App = ctx.GetService("App");

    const changed = ctx.CreateSignal();
    const changesLive = Contracts.Use("review.changes");
    const fileReviewStore = Store.Value("fileReviewStatuses", {});

    fileReviewStore.Changed.Connect(() => {
        changed.Fire();
    });

    function notify() {
        changed.Fire();
    }

    /** @param {string | null | undefined} sessionId @param {string | null | undefined} directory @returns {Scope} */
    function scopeFor(sessionId, directory) {
        const session = sessionId ? Sessions.Get(sessionId) : Sessions.Routed();
        return {
            serverId: session && session.serverId ? session.serverId : "",
            directory: directory || (session && session.directory ? session.directory : ""),
        };
    }

    /** @param {Scope} scope @param {string} method @param {Record<string, unknown>} input @returns {Promise<any>} */
    async function callRpc(scope, method, input) {
        /** @type {{ directory: string, server?: string }} */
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

    /** @type {(immediate?: boolean) => void} */
    let persistDrafts = () => {};
    const state = createState({ rpc: callRpc, notify, onDraftsChanged: (immediate) => persistDrafts(immediate) });
    const draftStorage = createDraftStorage({
        App,
        snapshot: () => state.draftEntriesSnapshot(),
        onLoad: (entries) => {
            if (state.restoreDrafts(entries)) notify();
        },
    });
    persistDrafts = (immediate) => {
        if (immediate) void draftStorage.flush();
        else draftStorage.schedule();
    };
    task.defer(() => {
        void draftStorage.load();
    });
    ctx.Disposing.Connect(() => {
        draftStorage.dispose();
    });
    const uiState = createUiState({ state });
    // The fixed editors (fileFilter, commentEditor, summaryEditor) are created in that
    // order so each keeps rebinding to the same host slot across plugin reloads.
    const editors = createEditors(ctx, { state });
    const interaction = createInteraction({ state, notify });
    /** @type {import("./types").ReviewDialogState} */
    const reviewDialog = {
        action: "COMMENT",
        busy: false,
        error: null,
        scope: null,
        pr: null,
        draftKey: "",
    };
    const actions = createActions({
        state,
        notify,
        callRpc,
        System,
        Dialog,
        Toast,
        Layout,
        Composer,
        Menu,
        changesLive,
        fileReviewStore,
        editors,
        interaction,
        uiState,
        reviewDialog,
    });
    const times = createTimeFormatter({ System, I18n });

    const renderHeader = createHeaderRenderer({ state, refresh: actions.refresh, System }).renderHeader;
    const renderDiffContent = createDiffRenderer({
        state,
        notify,
        System,
        uiState,
        editors,
        actions,
        interaction,
        times,
    }).renderDiffContent;
    const renderFilesTab = createFilesRenderer({
        state,
        changed,
        notify,
        uiState,
        editors,
        actions,
        interaction,
        renderDiffContent,
    }).renderFilesTab;
    const renderConversationTab = createConversationRenderer({
        uiState,
        editors,
        actions,
        times,
        System,
        refresh: actions.refresh,
    }).renderConversationTab;
    const checksRenderer = createChecksRenderer({ times, System });
    const renderReviewDialog = createDialogRenderer({
        state,
        editors,
        actions,
        Dialog,
        notify,
        reviewDialog,
    }).renderReviewDialog;
    const renderPanel = createPanelRenderer({
        Sessions,
        scopeFor,
        state,
        changed,
        changesLive,
        fileReviewStore,
        I18n,
        Theme,
        editors,
        actions,
        renderHeader,
        renderFilesTab,
        renderConversationTab,
        renderChecksTab: checksRenderer.renderChecksTab,
        renderCommitsTab: checksRenderer.renderCommitsTab,
    }).renderPanel;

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
                `${changed.Version()}:${editors.summaryEditor.Version()}:${reviewDialog.action}:${reviewDialog.busy}:${reviewDialog.error || ""}:${state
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
            actions.openPrPanel(session.id);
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
            if (target) actions.openPrPanel(target);
        },
    });

    ctx.AddMenuItem({
        menu: "session.row",
        id: "open",
        title: "Pull request",
        icon: "github",
        order: 20,
        when: (sessionId) => Boolean(Sessions.Get(sessionId)),
        run: (sessionId) => {
            if (sessionId) actions.openPrPanel(sessionId);
        },
    });

    ctx.AddMenuItem({
        menu: "composer.add",
        id: "open-review",
        title: "Open pull request review",
        icon: "github",
        order: 20,
        when: () => Boolean(Sessions.Routed()),
        run: () => {
            const routed = Sessions.Routed();
            if (routed) actions.openPrPanel(routed.id);
        },
    });

    /** @param {Session | null | undefined} session */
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
            /** @type {Tone | undefined} */
            let tone;
            if (checks.failing > 0) tone = "danger";
            else if (checks.pending > 0) tone = "warning";
            else if (pr.state === "open" && !pr.isDraft) tone = "success";
            /** @type {ComposerPillView} */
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
                            key: "gh-review-pill-ask",
                            text: "Ask agent to review",
                            icon: "prompt",
                            w: "full",
                            size: "small",
                            variant: "ghost",
                            onPress: view.Handler(() => {
                                Popover.Close();
                                const review = state.reviewFor(scope);
                                const unresolvedCount =
                                    review && review.loaded && !review.threadsError
                                        ? review.threads.filter((thread) => !thread.isResolved).length
                                        : undefined;
                                actions.askAgent(scope, prompts.buildReviewPrompt(pr, unresolvedCount));
                            }),
                        }),
                        ui.button({
                            key: "gh-review-pill-open",
                            text: "Open pull request review",
                            icon: "github",
                            w: "full",
                            size: "small",
                            variant: "ghost",
                            onPress: view.Handler(() => {
                                Popover.Close();
                                actions.openPrPanel(props.sessionId);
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
