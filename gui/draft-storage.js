// Persists pending review drafts through the confined App data-file APIs so
// unsubmitted inline comments survive window/plugin reloads and app restarts.

const DRAFT_STORAGE_VERSION = 1;
const DRAFT_STORAGE_PATH = "drafts.json";
const DRAFT_WRITE_DELAY_MS = 400;

function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}

function normalizeDraft(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (typeof raw.id !== "string" || !raw.id) return null;
    if (typeof raw.path !== "string" || !raw.path) return null;
    if (!isFiniteNumber(raw.line) || raw.line <= 0) return null;
    if (raw.side !== "LEFT" && raw.side !== "RIGHT") return null;
    if (typeof raw.body !== "string") return null;
    if (raw.createdAt != null && !isFiniteNumber(raw.createdAt)) return null;

    const draft = {
        id: raw.id,
        path: raw.path,
        line: raw.line,
        side: raw.side,
        body: raw.body,
        createdAt: isFiniteNumber(raw.createdAt) ? raw.createdAt : 0,
    };
    if (isFiniteNumber(raw.startLine) && raw.startLine > 0) {
        draft.startLine = raw.startLine;
        draft.startSide = raw.startSide === "LEFT" ? "LEFT" : "RIGHT";
    }
    return draft;
}

/** Parses and validates the persisted drafts document, ignoring malformed entries. */
function parseDraftStorage(raw) {
    if (typeof raw !== "string" || !raw.trim()) return {};
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return {};
    }
    if (!parsed || typeof parsed !== "object" || parsed.version !== DRAFT_STORAGE_VERSION) return {};
    if (!parsed.entries || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)) return {};

    const entries = {};
    for (const [key, list] of Object.entries(parsed.entries)) {
        if (typeof key !== "string" || !key || !Array.isArray(list)) continue;
        const drafts = list.map(normalizeDraft).filter(Boolean);
        if (drafts.length > 0) entries[key] = drafts;
    }
    return entries;
}

/** Serializes the current drafts map into the on-disk JSON document. */
function serializeDraftStorage(entries) {
    const normalized = {};
    for (const [key, list] of Object.entries(entries || {})) {
        if (typeof key !== "string" || !key || !Array.isArray(list)) continue;
        const drafts = list.map(normalizeDraft).filter(Boolean);
        if (drafts.length > 0) normalized[key] = drafts;
    }
    return JSON.stringify({ version: DRAFT_STORAGE_VERSION, entries: normalized });
}

/**
 * Debounced writer around App.ReadDataFileAsync/WriteDataFileAsync.
 * `snapshot()` returns the current drafts map and `onLoad(entries)` receives restored entries.
 */
function createDraftStorage(options) {
    const App = options.App;
    const snapshot = options.snapshot;
    const onLoad = options.onLoad;
    const delay = typeof options.delay === "number" ? options.delay : DRAFT_WRITE_DELAY_MS;

    let timer = null;
    let disposed = false;
    let dirty = false;
    let writing = Promise.resolve();

    function schedule() {
        if (disposed) return;
        dirty = true;
        if (timer != null) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            void flush();
        }, delay);
    }

    function writeNow() {
        if (!dirty) return writing;
        dirty = false;
        const payload = serializeDraftStorage(snapshot());
        writing = writing
            .catch(() => {})
            .then(() => App.WriteDataFileAsync(DRAFT_STORAGE_PATH, payload))
            .then(() => {})
            .catch(() => {});
        return writing;
    }

    function flush() {
        if (timer != null) {
            clearTimeout(timer);
            timer = null;
        }
        return writeNow();
    }

    async function load() {
        try {
            const raw = await App.ReadDataFileAsync(DRAFT_STORAGE_PATH);
            const entries = parseDraftStorage(raw || "");
            if (disposed) return;
            if (Object.keys(entries).length > 0 && typeof onLoad === "function") onLoad(entries);
        } catch {
            // Missing or unreadable draft storage should never block plugin setup.
        }
    }

    function dispose() {
        if (disposed) return;
        if (timer != null) {
            clearTimeout(timer);
            timer = null;
        }
        disposed = true;
        void writeNow();
    }

    return { load, schedule, flush, dispose };
}

module.exports = {
    DRAFT_STORAGE_VERSION,
    DRAFT_STORAGE_PATH,
    DRAFT_WRITE_DELAY_MS,
    parseDraftStorage,
    serializeDraftStorage,
    createDraftStorage,
};
