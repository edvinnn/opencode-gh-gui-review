// Host-owned editor slots. The fixed fields (fileFilter, commentEditor, summaryEditor)
// are created in that order so each keeps rebinding to the same host slot across plugin
// reloads; dynamic editors are created on demand for replies, drafts and inline comments.

/** @typedef {import("./types").Scope} Scope */
/** @typedef {import("./types").Draft} Draft */
/** @typedef {import("./types").InlineEditorState} InlineEditorState */

/**
 * @param {WindowContext} ctx
 * @param {{ state: { scopeKey(scope: Scope): string, updateDraft(key: string, id: string, body: string): void } }} options
 */
function createEditors(ctx, options) {
    const state = options.state;

    const fileFilter = ctx.CreateEditor("");
    const commentEditor = ctx.CreateEditor("");
    const summaryEditor = ctx.CreateEditor("");

    /** @type {Map<string, Editor>} */
    const replyEditors = new Map();
    /** @type {Map<string, Editor>} */
    const draftEditors = new Map();
    /** @type {Map<string, Editor>} */
    const inlineEditors = new Map();
    /** @type {InlineEditorState | null} */
    let inlineEditor = null;

    /** @param {Scope} scope @param {string} threadId @returns {string} */
    function replyEditorKey(scope, threadId) {
        return `${state.scopeKey(scope)}\u0000${threadId}`;
    }

    /** @param {Scope} scope @param {string} threadId @returns {Editor} */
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

    /** @param {string} prDraftKey @param {Draft} draft @returns {Editor} */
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

    /** @param {string} prDraftKey @param {string} id */
    function deleteDraftEditor(prDraftKey, id) {
        draftEditors.delete(`${prDraftKey}\u0000${id}`);
    }

    /** @param {string} prDraftKey */
    function clearDraftEditors(prDraftKey) {
        const prefix = `${prDraftKey}\u0000`;
        for (const key of Array.from(draftEditors.keys())) {
            if (key.startsWith(prefix)) draftEditors.delete(key);
        }
    }

    /** Gets or creates the inline editor slot for a comment anchor key. @param {string} key @returns {Editor} */
    function inlineSlot(key) {
        let editor = inlineEditors.get(key);
        if (!editor) {
            editor = ctx.CreateEditor("");
            inlineEditors.set(key, editor);
        }
        return editor;
    }

    /** The open inline comment record, or null. @returns {InlineEditorState | null} */
    function inline() {
        return inlineEditor;
    }

    /** @param {InlineEditorState | null} record */
    function setInline(record) {
        inlineEditor = record;
    }

    /** Blurs and clears the open inline editor, if any. */
    function blurInline() {
        if (inlineEditor) {
            inlineEditor.editor.Blur();
            inlineEditor = null;
        }
    }

    function dynamicEditorVersions() {
        let out = "";
        if (inlineEditor) out += `:i${inlineEditor.editor.Version()}`;
        for (const editor of draftEditors.values()) out += `:d${editor.Version()}`;
        for (const editor of replyEditors.values()) out += `:r${editor.Version()}`;
        return out;
    }

    return {
        fileFilter,
        commentEditor,
        summaryEditor,
        replyEditors,
        draftEditors,
        inlineEditors,
        replyEditorFor,
        ensureDraftEditor,
        deleteDraftEditor,
        clearDraftEditors,
        inlineSlot,
        inline,
        setInline,
        blurInline,
        dynamicEditorVersions,
    };
}

module.exports = { createEditors };
