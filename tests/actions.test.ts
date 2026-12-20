import { describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

const { createActions } = loadCjs<{
  createActions: (options: any) => any
}>("gui/actions.js")

function fixture(summary: any, draftKeys: string[]) {
  const cleared: string[] = []
  const state = {
    scopeKey: () => "srv\n/repo",
    reviewFor: () => ({ files: [], threads: [] }),
    summaryFor: () => summary,
    draftKeys: () => draftKeys,
    draftKey: (_scope: any, number: number) => `srv\n/repo\n${number}`,
    draftsFor: (key: string) => (key === "srv\n/repo\n7" ? [{ id: "a" }] : []),
    clearDrafts: (key: string) => cleared.push(key),
  }
  const editors = {
    replyEditors: new Map(),
    draftEditors: new Map<string, any>([
      ["srv\n/repo\n7\u0000a", {}],
      ["srv\n/repo\n8\u0000b", {}],
    ]),
    inlineEditors: new Map(),
    inline: () => null,
    setInline: () => {},
  }
  const actions = createActions({
    state,
    notify: () => {},
    callRpc: async () => ({}),
    System: {},
    Dialog: {},
    Toast: {},
    Layout: {},
    Composer: {},
    Menu: {},
    changesLive: {
      Changed: {
        Connect: () => ({ Connected: true, Disconnect: () => {} }),
      },
    },
    fileReviewStore: { Get: () => ({}) },
    editors,
    interaction: { pruneSelection: () => {} },
    uiState: { threadUiById: new Map() },
    reviewDialog: {},
  })
  return { actions, cleared, editors }
}

describe("prune draft preservation", () => {
  it("keeps drafts and draft editors when the summary has no PR", () => {
    const f = fixture({ pr: null, error: { code: "timeout" } }, ["srv\n/repo\n7"])
    f.actions.prune({ serverId: "srv", directory: "/repo" })
    expect(f.cleared).toEqual([])
    expect(Array.from(f.editors.draftEditors.keys())).toEqual(["srv\n/repo\n7\u0000a", "srv\n/repo\n8\u0000b"])
  })

  it("prunes stale drafts only when the active PR is known", () => {
    const f = fixture({ pr: { number: 7 }, error: null }, ["srv\n/repo\n7", "srv\n/repo\n8"])
    f.actions.prune({ serverId: "srv", directory: "/repo" })
    expect(f.cleared).toEqual(["srv\n/repo\n8"])
    expect(Array.from(f.editors.draftEditors.keys())).toEqual(["srv\n/repo\n7\u0000a"])
  })
})

describe("openInReview", () => {
  function fixture(initialState: "pending" | "active") {
    const calls: any[][] = []
    const live = {
      focus: (sessionId: string, path: string) => calls.push(["focus", sessionId, path]),
    }
    let contractState = initialState
    let onChanged: (() => void) | null = null
    const actions = createActions({
      state: {},
      notify: () => {},
      callRpc: async () => ({}),
      System: {},
      Dialog: {},
      Toast: {
        Info: (title: string, description?: string) => calls.push(["toast", title, description]),
      },
      Layout: {
        OpenPanel: (panelId: string, options: any) => calls.push(["open", panelId, options]),
      },
      Composer: {},
      Menu: {},
      changesLive: {
        State: () => contractState,
        Get: () => (contractState === "active" ? live : null),
        Changed: {
          Connect: (cb: () => void) => {
            onChanged = cb
            return { Connected: true, Disconnect: () => {} }
          },
        },
      },
      fileReviewStore: { Get: () => ({}) },
      editors: {
        replyEditors: new Map(),
        draftEditors: new Map(),
        inlineEditors: new Map(),
        inline: () => null,
        setInline: () => {},
      },
      interaction: { pruneSelection: () => {} },
      uiState: { threadUiById: new Map() },
      reviewDialog: {},
    })
    return {
      actions,
      calls,
      activate: () => {
        contractState = "active"
        if (onChanged) onChanged()
      },
    }
  }

  it("opens the Review tab, focuses an active file, and explains its local scope", () => {
    const f = fixture("active")
    f.actions.openInReview("ses_1", { path: "src/a.ts" })
    expect(f.calls).toEqual([
      ["open", "review:changes", { sessionId: "ses_1" }],
      ["focus", "ses_1", "src/a.ts"],
      [
        "toast",
        "Opened local changes in Review",
        "The built-in Review tab shows Git changes by default. Switch its scope there for branch changes, or use this panel's Files tab for the PR diff.",
      ],
    ])
  })

  it("waits for the review.changes contract before focusing", () => {
    const f = fixture("pending")
    f.actions.openInReview("ses_1", { path: "src/a.ts" })
    expect(f.calls).toEqual([
      ["open", "review:changes", { sessionId: "ses_1" }],
      [
        "toast",
        "Opened local changes in Review",
        "The built-in Review tab shows Git changes by default. Switch its scope there for branch changes, or use this panel's Files tab for the PR diff.",
      ],
    ])
    f.activate()
    expect(f.calls[f.calls.length - 1]).toEqual(["focus", "ses_1", "src/a.ts"])
  })

  it("shows the local-scope hint only once", () => {
    const f = fixture("active")
    f.actions.openInReview("ses_1", { path: "src/a.ts" })
    f.actions.openInReview("ses_1", { path: "src/b.ts" })
    expect(f.calls.filter((call) => call[0] === "toast")).toHaveLength(1)
    expect(f.calls.filter((call) => call[0] === "focus")).toEqual([
      ["focus", "ses_1", "src/a.ts"],
      ["focus", "ses_1", "src/b.ts"],
    ])
  })
})
