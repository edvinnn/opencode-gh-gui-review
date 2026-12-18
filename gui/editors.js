// Host-owned editor slots. The fixed fields (fileFilter, commentEditor, summaryEditor)
// are created in that order so each keeps rebinding to the same host slot across plugin
// reloads; dynamic editors are created on demand for replies, drafts and inline comments.

function createEditors(ctx, options) {
    const state = options.state;

    const fileFilter = ctx.CreateEditor("");
    const commentEditor = ctx.CreateEditor("");
    const summaryEditor = ctx.CreateEditor("");

    const replyEditors = new Map();
    const draftEditors = new Map();
    const inlineEditors = new Map();
    let inlineEditor = null;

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

    /** Gets or creates the inline editor slot for a comment anchor key. */
    function inlineSlot(key) {
        let editor = inlineEditors.get(key);
        if (!editor) {
            editor = ctx.CreateEditor("");
            inlineEditors.set(key, editor);
        }
        return editor;
    }

    /** The open inline comment record, or null. */
    function inline() {
        return inlineEditor;
    }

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
