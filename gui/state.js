// Cached PR summary/review data and pending inline draft comments.
// The host wiring passes `rpc(scope, method, input)` and `notify()`.

const EMPTY_UI = { activeTab: "files", selectedPath: null };
const REVIEW_TTL = 60_000;

function clientFailure(error) {
    return {
        code: "unknown",
        message: error instanceof Error ? error.message : String(error),
        hint: "Check that the OpenCode server is running and try again.",
    };
}

function createState(options) {
    const rpc = options.rpc;
    const notify = options.notify || (() => {});
    const onDraftsChanged =
        typeof options.onDraftsChanged === "function" ? options.onDraftsChanged : null;

    function draftsChanged(immediate) {
        if (onDraftsChanged) onDraftsChanged(Boolean(immediate));
    }

    const summaries = new Map();
    const summaryInflight = new Map();
    const reviews = new Map();
    const reviewInflight = new Map();
    const reviewUi = new Map();
    const drafts = new Map();

    function scopeKey(scope) {
        return `${scope.serverId}\n${scope.directory}`;
    }

    function reviewScope(scope) {
        return scopeKey(scope);
    }

    function draftKey(scope, number) {
        return `${scope.serverId}\n${scope.directory}\n${number}`;
    }

    function summaryFor(scope) {
        return summaries.get(scopeKey(scope));
    }

    function reviewFor(scope) {
        return reviews.get(reviewScope(scope));
    }

    function reviewUiFor(scope) {
        return reviewUi.get(scopeKey(scope)) || EMPTY_UI;
    }

    function isSummaryInflight(scope) {
        return summaryInflight.has(scopeKey(scope));
    }

    function isReviewInflight(scope) {
        return reviewInflight.has(reviewScope(scope));
    }

    function setActiveReviewTab(scope, tab) {
        const key = scopeKey(scope);
        const current = reviewUi.get(key) || EMPTY_UI;
        if (current.activeTab === tab) return;
        reviewUi.set(key, { activeTab: tab, selectedPath: current.selectedPath });
        notify();
    }

    function setSelectedReviewPath(scope, path) {
        const key = scopeKey(scope);
        const current = reviewUi.get(key) || EMPTY_UI;
        if (current.selectedPath === path) return;
        reviewUi.set(key, { activeTab: current.activeTab, selectedPath: path });
        notify();
    }

    function ensureSummary(scope, force) {
        const key = scopeKey(scope);
        const existing = summaries.get(key);
        if (!force && existing && !existing.loading) {
            if (existing.pr && Date.now() - existing.fetchedAt < 60_000) return Promise.resolve(existing);
            if (existing.error && Date.now() - existing.fetchedAt < 10_000) return Promise.resolve(existing);
        }
        const active = summaryInflight.get(key);
        if (active) return active;

        const previous = existing ? existing.pr : null;
        summaries.set(key, {
            loading: true,
            pr: previous,
            error: null,
            fetchedAt: existing ? existing.fetchedAt : 0,
        });
        notify();

        const task = (async () => {
            let result;
            try {
                result = await rpc(scope, "summary", { directory: scope.directory });
            } catch (error) {
                result = { ok: false, error: clientFailure(error) };
            }
            if (!result || typeof result !== "object") {
                result = { ok: false, error: clientFailure(new Error("Invalid summary response")) };
            }
            // `no-pr` is authoritative for the current branch, so drop any PR cached for a
            // different branch instead of leaving a stale pill/panel behind after a failed refresh.
            const keepPrevious = !result.ok && !(result.error && result.error.code === "no-pr");
            const entry = result.ok
                ? { loading: false, pr: result.pr, error: null, fetchedAt: Date.now() }
                : {
                      loading: false,
                      pr: keepPrevious ? previous : null,
                      error: result.error || clientFailure(new Error("Summary failed")),
                      fetchedAt: Date.now(),
                  };
            summaries.set(key, entry);
            notify();
            return entry;
        })().finally(() => {
            summaryInflight.delete(key);
        });

        summaryInflight.set(key, task);
        return task;
    }

    function scheduleSummary(scope, force) {
        if (!scope || !scope.directory) return;
        void ensureSummary(scope, Boolean(force)).catch(() => {});
    }

    function emptyReviewEntry(prKey, loading) {
        return {
            prKey,
            files: [],
            threads: [],
            comments: [],
            reviews: [],
            filesError: null,
            threadsError: null,
            conversationError: null,
            loaded: !loading,
            loading,
            fetchedAt: loading ? 0 : Date.now(),
        };
    }

    function reviewPrKey(directory, pr) {
        return `${directory}\n${pr.number}\n${pr.headSha}`;
    }

    async function readResult(scope, method, input) {
        try {
            const output = await rpc(scope, method, input);
            if (!output || typeof output !== "object") {
                return { ok: false, error: clientFailure(new Error(`Invalid ${method} response`)) };
            }
            return output;
        } catch (error) {
            return { ok: false, error: clientFailure(error) };
        }
    }

    function ensureReview(scope, force) {
        const key = reviewScope(scope);
        const existing = reviews.get(key);
        const summaryEntry = summaryFor(scope);
        const summaryPr = summaryEntry ? summaryEntry.pr : null;
        if (
            !force &&
            existing &&
            existing.loaded &&
            !existing.loading &&
            !existing.filesError &&
            !existing.threadsError &&
            !existing.conversationError &&
            summaryPr &&
            existing.prKey === reviewPrKey(scope.directory, summaryPr) &&
            Date.now() - existing.fetchedAt < REVIEW_TTL
        ) {
            return Promise.resolve();
        }
        const active = reviewInflight.get(key);
        if (active) return active;

        const previous = existing;
        reviews.set(key, {
            prKey: previous ? previous.prKey : "",
            files: previous ? previous.files : [],
            threads: previous ? previous.threads : [],
            comments: previous ? previous.comments : [],
            reviews: previous ? previous.reviews : [],
            filesError: previous ? previous.filesError : null,
            threadsError: previous ? previous.threadsError : null,
            conversationError: previous ? previous.conversationError : null,
            loaded: previous ? previous.loaded : false,
            loading: true,
            fetchedAt: previous ? previous.fetchedAt : 0,
        });
        notify();

        const task = (async () => {
            const currentSummary = await ensureSummary(scope, force);
            const pr = currentSummary ? currentSummary.pr : null;
            if (!pr) {
                reviews.set(key, {
                    prKey: "",
                    files: [],
                    threads: [],
                    comments: [],
                    reviews: [],
                    filesError: null,
                    threadsError: null,
                    conversationError: null,
                    loaded: true,
                    loading: false,
                    fetchedAt: Date.now(),
                });
                setSelectedReviewPath(scope, null);
                notify();
                return;
            }

            const nextKey = reviewPrKey(scope.directory, pr);
            const existingNow = reviews.get(key);
            if (!existingNow || existingNow.prKey !== nextKey) {
                reviews.set(key, emptyReviewEntry(nextKey, true));
                setSelectedReviewPath(scope, null);
                notify();
            }

            const inputs = { directory: scope.directory, number: pr.number };
            const [filesResult, threadsResult, conversationResult] = await Promise.all([
                readResult(scope, "files", inputs),
                readResult(scope, "threads", inputs),
                readResult(scope, "conversation", inputs),
            ]);

            const current = reviews.get(key);
            reviews.set(key, {
                prKey: nextKey,
                files: filesResult.ok ? filesResult.files : current ? current.files : [],
                threads: threadsResult.ok ? threadsResult.threads : current ? current.threads : [],
                comments: conversationResult.ok ? conversationResult.comments : current ? current.comments : [],
                reviews: conversationResult.ok ? conversationResult.reviews : current ? current.reviews : [],
                filesError: filesResult.ok ? null : filesResult.error,
                threadsError: threadsResult.ok ? null : threadsResult.error,
                conversationError: conversationResult.ok ? null : conversationResult.error,
                loaded: true,
                loading: false,
                fetchedAt: Date.now(),
            });

            if (filesResult.ok) {
                const selected = reviewUiFor(scope).selectedPath;
                if (!selected || !filesResult.files.some((file) => file.path === selected)) {
                    setSelectedReviewPath(scope, filesResult.files[0] ? filesResult.files[0].path : null);
                }
            }
            notify();
        })().finally(() => {
            reviewInflight.delete(key);
        });

        reviewInflight.set(key, task);
        return task;
    }

    function draftsFor(key) {
        return drafts.get(key) || [];
    }

    function addDraft(key, draft) {
        drafts.set(key, [...(drafts.get(key) || []), draft]);
        draftsChanged(true);
        notify();
    }

    function updateDraft(key, id, body) {
        const list = drafts.get(key);
        if (!list) return;
        let changed = false;
        const next = list.map((draft) => {
            if (draft.id !== id || draft.body === body) return draft;
            changed = true;
            return { ...draft, body };
        });
        if (!changed) return;
        drafts.set(key, next);
        draftsChanged(false);
        // Deliberately quiet for renders: called from an editor's Changed signal on every keystroke.
    }

    function removeDraft(key, id) {
        const list = drafts.get(key);
        if (!list) return;
        const next = list.filter((draft) => draft.id !== id);
        if (next.length === list.length) return;
        if (next.length === 0) drafts.delete(key);
        else drafts.set(key, next);
        draftsChanged(true);
        notify();
    }

    function clearDrafts(key) {
        if (!drafts.delete(key)) return;
        draftsChanged(true);
        notify();
    }

    function draftKeys() {
        return Array.from(drafts.keys());
    }

    /** @returns {Record<string, any[]>} */
    function draftEntriesSnapshot() {
        /** @type {Record<string, any[]>} */
        const entries = {};
        for (const [key, list] of drafts.entries()) {
            entries[key] = list.map((draft) => ({ ...draft }));
        }
        return entries;
    }

    /** Merges restored drafts by id, preserving any drafts created before loading finished. */
    function restoreDrafts(entries) {
        if (!entries || typeof entries !== "object") return false;
        let changed = false;
        for (const [key, list] of Object.entries(entries)) {
            if (typeof key !== "string" || !key || !Array.isArray(list)) continue;
            const existing = drafts.get(key) || [];
            const ids = new Set(existing.map((draft) => draft.id));
            const merged = existing.slice();
            for (const draft of list) {
                if (!draft || typeof draft !== "object" || typeof draft.id !== "string" || !draft.id) continue;
                if (ids.has(draft.id)) continue;
                merged.push({ ...draft });
                ids.add(draft.id);
                changed = true;
            }
            if (merged.length !== existing.length) drafts.set(key, merged);
        }
        return changed;
    }

    return {
        scopeKey,
        reviewScope,
        draftKey,
        summaryFor,
        reviewFor,
        reviewUiFor,
        isSummaryInflight,
        isReviewInflight,
        setActiveReviewTab,
        setSelectedReviewPath,
        ensureSummary,
        scheduleSummary,
        ensureReview,
        draftsFor,
        draftKeys,
        draftEntriesSnapshot,
        restoreDrafts,
        addDraft,
        updateDraft,
        removeDraft,
        clearDrafts,
    };
}

module.exports = { createState, clientFailure };
