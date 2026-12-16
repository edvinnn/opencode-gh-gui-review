import {
  Command,
  ComposerPill,
  createKeyed,
  MenuItem,
  Panel,
  Style,
  type MountedSession,
  type PanelTab,
  type Plugin,
} from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { summarizeChecks } from "./format"
import { PrPanel } from "./panel"
import { scheduleSummary, summaryFor, summaryScope } from "./state"
import panelCss from "./styles.css?inline"

function PrTabLabel(props: { session: MountedSession }) {
  const pr = () => summaryFor(props.session.server.id, props.session.directory)?.pr ?? null
  return (
    <span class="ghr-tab-trigger" title={pr() ? `Pull request #${pr()!.number}` : "Pull request"}>
      {pr() ? `#${pr()!.number}` : "PR"}
    </span>
  )
}

const prTab: PanelTab = {
  id: "pr",
  title: "Pull request",
  label: (state) => <PrTabLabel session={state.session} />,
  closable: "compact",
  draggable: true,
}

export const setup: Plugin.Setup<typeof definition> = (ctx) => {
  ctx.add(Style, panelCss)

  ctx.add(Panel, {
    id: "pr",
    region: "side",
    wide: true,
    mobile: {
      title: "Pull request",
      order: 25,
      kind: "tab",
      icon: "github",
    },
    list: (input) => (input.open.includes("pr") ? [prTab] : []),
    render: (props) => <PrPanel session={props.session} screen={props.screen} tab={props.tab} />,
  })

  ctx.add(
    Command,
    (): Command => ({
      id: "open",
      title: "Open pull request review",
      description: "Review the pull request of the current branch with GitHub context",
      keywords: "github gh pr pull request review",
      group: "GitHub",
      section: "session",
      bind: "mod+alt+p",
      slash: { name: "pr" },
      enabled: !!ctx.sessions.current(),
      run: () => {
        const session = ctx.sessions.current()
        if (session) ctx.layout.open(`${ctx.id}:pr`, session)
      },
    }),
  )

  ctx.add(
    MenuItem,
    (): MenuItem => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel",
        id: "open",
        title: "Pull request",
        icon: "github",
        order: 20,
        keybind: `${ctx.id}.open`,
        opened: !!session && ctx.layout.state(`${ctx.id}:pr`, session) !== "closed",
        run: () => {
          const current = ctx.sessions.current()
          if (current) ctx.layout.open(`${ctx.id}:pr`, current)
        },
      }
    },
  )

  // Load the current session's PR summary so the composer pill can appear without opening the panel.
  // Call the RPC on the session's own server so sessions hosted by a remote/WSL server use that server's gh CLI and paths.
  createKeyed(
    () => {
      const session = ctx.sessions.current()
      return session ? summaryScope(session.server.id, session.directory) : undefined
    },
    () => {
      const session = ctx.sessions.current()
      if (session) scheduleSummary(session.server, session.directory)
    },
  )

  ctx.add(ComposerPill, {
    id: "pr",
    order: 20,
    show: (input) => {
      const session = input.session
      const directory = session.directory
      const entry = summaryFor(session.server.id, directory)
      if (!entry) {
        queueMicrotask(() => scheduleSummary(session.server, directory))
        return undefined
      }
      const pr = entry.pr
      if (!pr) return undefined
      const checks = summarizeChecks(pr.checks)
      const tone =
        checks.failing > 0
          ? "danger"
          : checks.pending > 0
            ? "warning"
            : pr.state === "open" && !pr.isDraft
              ? "success"
              : undefined
      return {
        icon: "github",
        label: `#${pr.number} ${pr.title}`,
        title: `Pull request #${pr.number}: ${pr.title}`,
        tone,
        rows: [
          {
            id: "open",
            label: "Open pull request review",
            icon: "github",
            detail: `${pr.headRefName} → ${pr.baseRefName}`,
            run: () => ctx.layout.open(`${ctx.id}:pr`, input.session),
          },
          {
            id: "github",
            label: "Open on GitHub",
            icon: "outline-arrow-up-right",
            detail: `#${pr.number}`,
            run: () => ctx.system.openExternal(pr.url),
          },
        ],
      }
    },
  })
}
