// Shared JSDoc types for the GUI plugin's plain CommonJS modules.

export interface Scope {
    serverId: string;
    directory: string;
}

export interface Author {
    login: string;
    name?: string | null;
}

export interface Reviewer {
    name: string;
    kind?: string;
    state: string;
}

export interface Check {
    name: string;
    state: string;
    description?: string | null;
    url?: string | null;
    workflow?: string | null;
}

export interface Commit {
    oid: string;
    headline?: string;
    body?: string;
    author?: string;
    date?: string;
    url?: string | null;
}

export interface PrSummary {
    number: number;
    title: string;
    body?: string;
    state: string;
    isDraft: boolean;
    createdAt?: string;
    updatedAt?: string;
    mergedAt?: string | null;
    closedAt?: string | null;
    url: string;
    host?: string;
    owner: string;
    repo: string;
    author: Author | null;
    baseRefName: string;
    headRefName: string;
    additions: number;
    deletions: number;
    changedFiles: number;
    headSha: string;
    baseSha?: string;
    mergeable?: string;
    reviewDecision?: string | null;
    reviewers: Reviewer[];
    checks: Check[];
    labels: string[];
    isCrossRepository: boolean;
    commits: Commit[];
}

export interface PrFile {
    path: string;
    previousPath?: string | null;
    status: string;
    additions: number;
    deletions: number;
    changes: number;
    patch?: string | null;
    sha?: string | null;
    blobUrl?: string | null;
}

export interface ReviewComment {
    id: number;
    author?: Author | null;
    body: string;
    createdAt: string;
    updatedAt?: string;
    url?: string;
    replyToId?: number | null;
}

export interface ReviewNote extends ReviewComment {
    path: string;
    line?: number | null;
    originalLine?: number | null;
    side?: "LEFT" | "RIGHT" | null;
}

export interface ReviewThread {
    id: string;
    isResolved: boolean;
    isOutdated: boolean;
    path: string;
    line?: number | null;
    originalLine?: number | null;
    side?: "LEFT" | "RIGHT" | null;
    startLine?: number | null;
    comments: ReviewComment[];
}

export interface IssueComment {
    id: number;
    author?: Author | null;
    body: string;
    createdAt: string;
    updatedAt?: string;
    url?: string;
    association?: string | null;
}

export interface PrReview {
    id: number;
    author?: Author | null;
    state: string;
    body: string;
    submittedAt?: string | null;
    url?: string;
    comments?: ReviewNote[];
}

export interface PrError {
    code: string;
    message: string;
    hint?: string | null;
}

export interface SummaryEntry {
    loading: boolean;
    pr: PrSummary | null;
    error: PrError | null;
    fetchedAt: number;
}

export interface ReviewEntry {
    prKey: string;
    files: PrFile[];
    threads: ReviewThread[];
    comments: IssueComment[];
    reviews: PrReview[];
    filesError: PrError | null;
    threadsError: PrError | null;
    conversationError: PrError | null;
    loaded: boolean;
    loading: boolean;
    fetchedAt: number;
}

export interface ReviewUi {
    activeTab: string;
    selectedPath: string | null;
}

export interface Draft {
    id: string;
    path: string;
    line: number;
    side: "LEFT" | "RIGHT";
    body: string;
    createdAt: number;
    startLine?: number;
    startSide?: "LEFT" | "RIGHT";
}

export type DraftEntries = Record<string, Draft[]>;

export interface FileUi {
    showResolved: boolean;
    sidebarOpen: boolean;
    mobileList: boolean;
    wrapLines: boolean;
    outdatedOpenByPath: Map<string, boolean>;
}

export interface ThreadUi {
    expanded: boolean;
    replying: boolean;
    busy: string | null;
    error: string | null;
}

export interface ConversationUi {
    busy: boolean;
    error: string | null;
}

export interface InlineEditorState {
    key: string;
    scope: Scope;
    filePath: string;
    side: "LEFT" | "RIGHT";
    line: number;
    startLine: number | null;
    startSide: "LEFT" | "RIGHT" | null;
    editor: Editor;
}

export interface DiffRow {
    kind: "add" | "del" | "context";
    oldLine: number | null;
    newLine: number | null;
    content: string;
}

export interface DiffHunk {
    header: string;
    section: string;
    oldStart: number;
    oldLines: number;
    newStart: number;
    newLines: number;
    rows: DiffRow[];
}

export interface LineSelection {
    scopeKey: string;
    filePath: string;
    side: "LEFT" | "RIGHT";
    startLine: number | null;
    line: number;
    anchorIndex: number;
    targetIndex: number;
    dragging: boolean;
}

export interface LineDrag {
    scopeKey: string;
    filePath: string;
    side: "LEFT" | "RIGHT";
    anchorIndex: number;
    targetIndex: number;
    rows: DiffRow[];
    hunkStart: number;
    hunkEnd: number;
    usedHover: boolean;
    moved: boolean;
}

export interface FileReviewMap {
    [prKey: string]: Record<string, string>;
}

export interface FileReviewProgress {
    reviewed: number;
    total: number;
}

export interface CommentCounts {
    published: number;
    unresolved: number;
    staged: number;
}

export interface ReviewActionHandlers {
    draftCount: number;
    onOpenReview: () => void;
    onAskAgent: () => void;
}

export interface StateApi {
    scopeKey(scope: Scope): string;
    reviewScope(scope: Scope): string;
    draftKey(scope: Scope, number: number): string;
    summaryFor(scope: Scope): SummaryEntry | undefined;
    reviewFor(scope: Scope): ReviewEntry | undefined;
    reviewUiFor(scope: Scope): ReviewUi;
    isSummaryInflight(scope: Scope): boolean;
    isReviewInflight(scope: Scope): boolean;
    setActiveReviewTab(scope: Scope, tab: string): void;
    setSelectedReviewPath(scope: Scope, path: string | null): void;
    ensureSummary(scope: Scope, force?: boolean): Promise<SummaryEntry>;
    scheduleSummary(scope: Scope | null | undefined, force?: boolean): void;
    ensureReview(scope: Scope, force?: boolean): Promise<void>;
    draftsFor(key: string): Draft[];
    draftKeys(): string[];
    draftEntriesSnapshot(): DraftEntries;
    restoreDrafts(entries: unknown): boolean;
    addDraft(key: string, draft: Draft): void;
    updateDraft(key: string, id: string, body: string): void;
    removeDraft(key: string, id: string): void;
    clearDrafts(key: string): void;
}

export interface UiStateApi {
    fileUi(scope: Scope): FileUi;
    threadUi(scope: Scope, thread: ReviewThread): ThreadUi;
    conversationUi(scope: Scope): ConversationUi;
    threadUiKey(scope: Scope, threadId: string): string;
    threadUiById: Map<string, ThreadUi>;
}

export interface EditorsApi {
    fileFilter: Editor;
    commentEditor: Editor;
    summaryEditor: Editor;
    replyEditors: Map<string, Editor>;
    draftEditors: Map<string, Editor>;
    inlineEditors: Map<string, Editor>;
    replyEditorFor(scope: Scope, threadId: string): Editor;
    ensureDraftEditor(prDraftKey: string, draft: Draft): Editor;
    deleteDraftEditor(prDraftKey: string, id: string): void;
    clearDraftEditors(prDraftKey: string): void;
    inlineSlot(key: string): Editor;
    inline(): InlineEditorState | null;
    setInline(record: InlineEditorState | null): void;
    blurInline(): void;
    dynamicEditorVersions(): string;
}

export interface InteractionApi {
    selectionForFile(scope: Scope, filePath: string): LineSelection | null;
    selectionVersionFor(scope: Scope, filePath: string): string;
    handleLineDrag(
        scope: Scope,
        file: PrFile,
        side: "LEFT" | "RIGHT",
        index: number,
        rows: DiffRow[],
        hunkStart: number,
        hunkEnd: number,
        event: UiEvent,
    ): void;
    handleRowHover(scope: Scope, filePath: string, index: number): void;
    clearSelection(): void;
    cancelSelection(): void;
    plusClickBlocked(): boolean;
    pruneSelection(scopeKey: string, paths: Set<string>): void;
}

export interface RpcScopeOptions {
    directory: string;
    server?: string;
}

export interface TimeFormatter {
    relativeTime(value: string | null | undefined): string;
    absoluteTime(value: string | null | undefined): string;
}

export interface ReviewDialogState {
    action: "COMMENT" | "APPROVE" | "REQUEST_CHANGES";
    busy: boolean;
    error: string | null;
    scope: Scope | null;
    pr: PrSummary | null;
    draftKey: string;
}

export type RpcCall = (
    scope: Scope,
    method: string,
    input: Record<string, unknown>,
) => Promise<any>;
