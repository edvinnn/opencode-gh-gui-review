import { describe, expect, it, vi } from "vitest"
import { loadCjs } from "./load-cjs"

const draftStorage = loadCjs<any>("gui/draft-storage.js")

describe("draft storage serialization", () => {
  it("round-trips drafts and normalizes range fields", () => {
    const entries = {
      "srv\n/repo\n7": [
        {
          id: "one",
          path: "src/a.ts",
          line: 12,
          startLine: 10,
          startSide: "RIGHT",
          side: "RIGHT",
          body: "line one\nline two",
          createdAt: 123,
        },
      ],
    }
    const raw = draftStorage.serializeDraftStorage(entries)
    expect(draftStorage.parseDraftStorage(raw)).toEqual(entries)
  })

  it("drops malformed drafts and invalid documents", () => {
    const raw = JSON.stringify({
      version: 1,
      entries: {
        key: [
          { id: "one", path: "a.ts", line: 1, side: "RIGHT", body: "ok", createdAt: 1 },
          { id: "bad-side", path: "a.ts", line: 1, side: "TOP", body: "no" },
          { id: "bad-line", path: "a.ts", line: 0, side: "LEFT", body: "no" },
          null,
        ],
        empty: [{ id: "bad", path: "", line: 1, side: "RIGHT", body: "no" }],
      },
    })
    expect(draftStorage.parseDraftStorage(raw)).toEqual({
      key: [{ id: "one", path: "a.ts", line: 1, side: "RIGHT", body: "ok", createdAt: 1 }],
    })
    expect(draftStorage.parseDraftStorage("not json")).toEqual({})
    expect(draftStorage.parseDraftStorage(JSON.stringify({ version: 99, entries: {} }))).toEqual({})
    expect(draftStorage.parseDraftStorage("")).toEqual({})
  })
})

describe("createDraftStorage", () => {
  function fakeApp(initialRaw: string | null) {
    let raw = initialRaw
    let failWrites = false
    const writes: { path: string; content: string }[] = []
    let reads = 0
    return {
      App: {
        async ReadDataFileAsync() {
          reads++
          return raw
        },
        async WriteDataFileAsync(path: string, content: string) {
          if (failWrites) throw new Error("disk full")
          writes.push({ path, content })
          raw = content
          return { bytes: content.length }
        },
      },
      writes,
      reads: () => reads,
      raw: () => raw,
      failWrites: (value: boolean) => {
        failWrites = value
      },
    }
  }

  it("loads persisted entries and writes snapshots on flush", async () => {
    const stored = draftStorage.serializeDraftStorage({
      key: [{ id: "one", path: "a.ts", line: 2, side: "LEFT", body: "saved", createdAt: 5 }],
    })
    const app = fakeApp(stored)
    const loaded: any[] = []
    const storage = draftStorage.createDraftStorage({
      App: app.App,
      snapshot: () => ({
        key: [{ id: "one", path: "a.ts", line: 2, side: "LEFT", body: "updated", createdAt: 5 }],
      }),
      onLoad: (entries: any) => loaded.push(entries),
    })

    await storage.load()
    expect(loaded).toHaveLength(1)
    expect(loaded[0].key[0].body).toBe("saved")

    storage.schedule()
    await storage.flush()
    expect(app.writes).toHaveLength(1)
    expect(app.writes[0].path).toBe("drafts.json")
    expect(draftStorage.parseDraftStorage(app.raw()).key[0].body).toBe("updated")

    await storage.flush()
    expect(app.writes).toHaveLength(1)
  })

  it("does not write on dispose when no draft changed", async () => {
    const app = fakeApp("existing")
    const storage = draftStorage.createDraftStorage({
      App: app.App,
      snapshot: () => ({}),
    })
    storage.dispose()
    await Promise.resolve()
    expect(app.writes).toHaveLength(0)
  })

  it("does not restore after dispose", async () => {
    const stored = draftStorage.serializeDraftStorage({
      key: [{ id: "one", path: "a.ts", line: 2, side: "LEFT", body: "saved", createdAt: 5 }],
    })
    const app = fakeApp(stored)
    const loaded: any[] = []
    const storage = draftStorage.createDraftStorage({
      App: app.App,
      snapshot: () => ({}),
      onLoad: (entries: any) => loaded.push(entries),
    })
    storage.dispose()
    await storage.load()
    expect(app.reads()).toBe(1)
    expect(loaded).toHaveLength(0)
  })

  it("retries a failed write on the next flush", async () => {
    const app = fakeApp(null)
    let body = "first"
    const storage = draftStorage.createDraftStorage({
      App: app.App,
      snapshot: () => ({
        key: [{ id: "one", path: "a.ts", line: 2, side: "RIGHT", body, createdAt: 5 }],
      }),
    })

    app.failWrites(true)
    storage.schedule()
    await storage.flush()
    expect(app.writes).toHaveLength(0)

    app.failWrites(false)
    body = "second"
    await storage.flush()
    expect(app.writes).toHaveLength(1)
    expect(draftStorage.parseDraftStorage(app.raw()).key[0].body).toBe("second")
  })

  it("debounces writes and flushes pending changes on dispose", async () => {
    vi.useFakeTimers()
    try {
      const app = fakeApp(null)
      const storage = draftStorage.createDraftStorage({
        App: app.App,
        snapshot: () => ({}),
        delay: 25,
      })

      storage.schedule()
      storage.schedule()
      expect(app.writes).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(25)
      expect(app.writes).toHaveLength(1)

      storage.schedule()
      storage.dispose()
      await vi.runAllTimersAsync()
      expect(app.writes).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
