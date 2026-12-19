// Ephemeral per-scope UI state: file sidebar toggles, thread expansion/busy flags and
// conversation busy flags. Unlike the data cache in state.js these never persist.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").ReviewThread} ReviewThread */
/** @typedef {import("./types").FileUi} FileUi */
/** @typedef {import("./types").ThreadUi} ThreadUi */
/** @typedef {import("./types").ConversationUi} ConversationUi */

/** @param {{ state: { scopeKey(scope: Scope): string } }} options */
function createUiState(options) {
    const state = options.state;

    /** @type {Map<string, FileUi>} */
    const fileUiByScope = new Map();
    /** @type {Map<string, ThreadUi>} */
    const threadUiById = new Map();
    /** @type {Map<string, ConversationUi>} */
    const conversationUiByScope = new Map();

    /** @param {Scope} scope @returns {FileUi} */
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

    /** @param {Scope} scope @param {string} threadId @returns {string} */
    function threadUiKey(scope, threadId) {
        return `${state.scopeKey(scope)}\u0000${threadId}`;
    }

    /** @param {Scope} scope @param {ReviewThread} thread @returns {ThreadUi} */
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

    /** @param {Scope} scope @returns {ConversationUi} */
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
