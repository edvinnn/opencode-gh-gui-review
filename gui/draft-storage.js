// Persists pending review drafts through the confined App data-file APIs so
// unsubmitted inline comments survive window/plugin reloads and app restarts.

const DRAFT_STORAGE_VERSION = 1;
const DRAFT_STORAGE_PATH = "drafts.json";
const DRAFT_WRITE_DELAY_MS = 400;

/**
 * @typedef {"LEFT" | "RIGHT"} DraftSide
 * @typedef {Object} Draft
 * @property {string} id
 * @property {string} path
 * @property {number} line
 * @property {DraftSide} side
 * @property {string} body
 * @property {number} createdAt
 * @property {number} [startLine]
 * @property {DraftSide} [startSide]
 * @typedef {Record<string, Draft[]>} DraftEntries
 * @typedef {Object} DraftStorageOptions
 * @property {{ ReadDataFileAsync(path: string): Promise<string | null>, WriteDataFileAsync(path: string, content: string): Promise<unknown> }} App
 * @property {() => DraftEntries} snapshot
 * @property {(entries: DraftEntries) => void} [onLoad]
 * @property {number} [delay]
 */

/** @param {unknown} value @returns {value is number} */
function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}

/** @param {unknown} raw @returns {Draft | null} */
function normalizeDraft(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = /** @type {Record<string, unknown>} */ (raw);
    if (typeof record.id !== "string" || !record.id) return null;
    if (typeof record.path !== "string" || !record.path) return null;
    if (!isFiniteNumber(record.line) || record.line <= 0) return null;
    if (record.side !== "LEFT" && record.side !== "RIGHT") return null;
    if (typeof record.body !== "string") return null;
    if (record.createdAt != null && !isFiniteNumber(record.createdAt)) return null;

    /** @type {Draft} */
    const draft = {
        id: record.id,
        path: record.path,
        line: record.line,
        side: record.side,
        body: record.body,
        createdAt: isFiniteNumber(record.createdAt) ? record.createdAt : 0,
    };
    if (isFiniteNumber(record.startLine) && record.startLine > 0) {
        draft.startLine = record.startLine;
        draft.startSide = record.startSide === "LEFT" ? "LEFT" : "RIGHT";
    }
    return draft;
}

/** @param {unknown[]} list @returns {Draft[]} */
function normalizeDrafts(list) {
    /** @type {Draft[]} */
    const drafts = [];
    for (const item of list) {
        const draft = normalizeDraft(item);
        if (draft) drafts.push(draft);
    }
    return drafts;
}

/** Parses and validates the persisted drafts document, ignoring malformed entries. @param {unknown} raw @returns {DraftEntries} */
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

    /** @type {DraftEntries} */
    const entries = {};
    for (const [key, list] of Object.entries(parsed.entries)) {
        if (typeof key !== "string" || !key || !Array.isArray(list)) continue;
        const drafts = normalizeDrafts(list);
        if (drafts.length > 0) entries[key] = drafts;
    }
    return entries;
}

/** Serializes the current drafts map into the on-disk JSON document. @param {DraftEntries} entries @returns {string} */
function serializeDraftStorage(entries) {
    /** @type {DraftEntries} */
    const normalized = {};
    for (const [key, list] of Object.entries(entries || {})) {
        if (typeof key !== "string" || !key || !Array.isArray(list)) continue;
        const drafts = normalizeDrafts(list);
        if (drafts.length > 0) normalized[key] = drafts;
    }
    return JSON.stringify({ version: DRAFT_STORAGE_VERSION, entries: normalized });
}

/**
 * Debounced writer around App.ReadDataFileAsync/WriteDataFileAsync.
 * `snapshot()` returns the current drafts map and `onLoad(entries)` receives restored entries.
 * @param {DraftStorageOptions} options
 */
function createDraftStorage(options) {
    const App = options.App;
    const snapshot = options.snapshot;
    const onLoad = options.onLoad;
    const delay = typeof options.delay === "number" ? options.delay : DRAFT_WRITE_DELAY_MS;

    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    let disposed = false;
    let dirty = false;
    let revision = 0;
    let chainRevision = -1;
    /** @type {Promise<void>} */
    let writing = Promise.resolve();

    function schedule() {
        if (disposed) return;
        dirty = true;
        revision++;
        if (timer != null) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            void flush();
        }, delay);
    }

    /** @returns {Promise<void>} */
    function writeNow() {
        if (!dirty) return writing;
        dirty = false;
        const captured = revision;
        const payload = serializeDraftStorage(snapshot());
        writing = writing
            .catch(() => {})
            .then(() => App.WriteDataFileAsync(DRAFT_STORAGE_PATH, payload))
            .then(
                () => {
                    if (captured > chainRevision) chainRevision = captured;
                    if (chainRevision >= revision) dirty = false;
                },
                () => {
                    if (revision <= captured && chainRevision < captured) dirty = true;
                },
            );
        return writing;
    }

    /** @returns {Promise<void>} */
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
