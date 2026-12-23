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
    fileReviewStore: { Get: () => ({}) },
    editors,
    interaction: { pruneSelection: () => {} },
    uiState: { threadUiById: new Map() },
    reviewDialog: {},
  })
  return { actions, cleared, editors }
}

describe("askAgent", () => {
  function fixture(existingText: string) {
    const calls: any[][] = []
    const actions = createActions({
      state: {},
      notify: () => {},
      callRpc: async () => ({}),
      System: {},
      Dialog: {},
      Toast: {
        Info: (title: string, description?: string) => calls.push(["toast", title, description]),
      },
      Layout: {},
      Composer: {
        Text: () => existingText,
        SetText: (text: string) => calls.push(["setText", text]),
        Focus: () => calls.push(["focus"]),
      },
      Menu: {},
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
    return { actions, calls }
  }

  it("appends the prompt to existing composer text and focuses without sending", () => {
    const f = fixture("Draft message")
    f.actions.askAgent({ serverId: "srv", directory: "/repo" }, "Review PR #42")
    expect(f.calls).toEqual([
      ["setText", "Draft message\n\nReview PR #42"],
      ["focus"],
      ["toast", "Prompt added to the composer", "Review it and press Enter to send."],
    ])
  })

  it("replaces an empty composer with the prompt", () => {
    const f = fixture("   ")
    f.actions.askAgent({ serverId: "srv", directory: "/repo" }, "Review PR #42")
    expect(f.calls[0]).toEqual(["setText", "Review PR #42"])
  })
})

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
