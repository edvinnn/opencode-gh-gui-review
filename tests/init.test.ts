import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadCjs } from "./load-cjs"

function pluginContext(panels: any[]) {
  const signal = () => ({ Fire() {}, Version: () => 0 })
  const change = { Connect: () => ({ Connected: true, Disconnect() {} }) }
  const services: Record<string, any> = {
    Sessions: {
      Routed: () => null,
      Get: () => null,
      RoutedChanged: change,
    },
    Server: { RpcAsync: async () => ({ ok: true, json: {} }) },
    Contracts: { Use: () => ({ Changed: change, State: () => "inactive", Get: () => null }) },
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
    AddComposerPill() {},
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
})
