import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

function pluginContext(panels: any[], pills: any[] = []) {
  const signal = () => ({
    Fire() {},
    Version: () => 0,
    Connect: () => ({ Connected: true, Disconnect() {} }),
  })
  const change = { Connect: () => ({ Connected: true, Disconnect() {} }) }
  const services: Record<string, any> = {
    Sessions: {
      Routed: () => null,
      Get: () => null,
      RoutedChanged: change,
    },
    Server: { RpcAsync: async () => ({ ok: true, json: {} }) },
    Layout: { PanelState: () => "closed", OpenPanel() {} },
    Dialog: {},
    Toast: { Info() {} },
    System: {},
    Composer: {},
    I18n: {},
    Theme: {},
    Popover: {},
    Menu: {},
    Store: { Value: () => ({ Changed: change, Get: () => ({}), Set() {} }) },
    App: { ReadDataFileAsync: async () => null, WriteDataFileAsync: async () => {} },
  }
  return {
    GetService: (name: string) => services[name],
    CreateSignal: signal,
    Disposing: change,
    CreateEditor: () => ({ SetText() {}, Version: () => 0, Changed: change, Blur() {} }),
    AddDialog() {},
    AddPanel: (spec: any) => panels.push(spec),
    AddCommand() {},
    AddMenuItem() {},
    AddComposerPill: (spec: any) => pills.push(spec),
  }
}

describe("panel launcher", () => {
  const originalTask = (globalThis as any).task

  beforeEach(() => {
    ;(globalThis as any).task = { defer() {} }
  })

  afterEach(() => {
    if (originalTask === undefined) delete (globalThis as any).task
    else (globalThis as any).task = originalTask
  })

  it("keeps the Pull request panel offered in the + menu and New tab view", () => {
    const plugin = {
      defineWindow: (setup: any) => setup,
    }
    const panels: any[] = []
    const setup = loadCjs<any>("gui/init.js", {
      "@opencode/plugin": plugin,
      "@opencode/ui": {},
    })
    setup(pluginContext(panels))

    expect(panels).toHaveLength(1)
    expect(panels[0]).toMatchObject({ id: "pr", title: "Pull request" })
    expect(panels[0].launcher).not.toBe(false)
  })

  it("registers the panel and composer pill without a Contracts service", () => {
    const plugin = {
      defineWindow: (setup: any) => setup,
    }
    const panels: any[] = []
    const pills: any[] = []
    const setup = loadCjs<any>("gui/init.js", {
      "@opencode/plugin": plugin,
      "@opencode/ui": {},
    })

    expect(() => setup(pluginContext(panels, pills))).not.toThrow()
    expect(panels).toHaveLength(1)
    expect(pills).toHaveLength(1)
    expect(pills[0]).toMatchObject({ id: "pr" })
  })
})
