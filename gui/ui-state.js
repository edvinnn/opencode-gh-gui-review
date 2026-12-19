// Ephemeral per-scope UI state: file sidebar toggles, thread expansion/busy flags and
// conversation busy flags. Unlike the data cache in state.js these never persist.

function createUiState(options) {
    const state = options.state;

    const fileUiByScope = new Map();
    const threadUiById = new Map();
    const conversationUiByScope = new Map();

    function fileUi(scope) {
        const key = state.scopeKey(scope);
        let current = fileUiByScope.get(key);
        if (!current) {
            current = {
                showResolved: false,
                sidebarOpen: true,
                mobileList: true,
                wrapLines: false,
                outdatedOpenByPath: new Map(),
            };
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

    return {
        fileUi,
        threadUi,
        conversationUi,
        threadUiKey,
        // Exposed for the stale-entry prune in actions.js.
        threadUiById,
    };
}

module.exports = { createUiState };
