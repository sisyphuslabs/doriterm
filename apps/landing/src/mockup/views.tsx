import { ChevronLeft, Ellipsis, Lock, MonitorSmartphone, PanelLeft, Plus, Search, Settings } from "lucide-react";
import {
  AgentRow,
  ApprovalBanner,
  ExtraKeysBar,
  IconButton,
  Kbd,
  MachineHeader,
  ScrollArea,
  SidebarFooter,
  SidebarFooterItem,
  SidebarSection,
  SpaceRow,
  StatusBar,
  StatusBarItem,
  StatusChip,
  TabBar,
  TerminalPreview,
  type TerminalLine,
} from "@doriface/ui";
import { TextView } from "../../../web/src/viewer/text-view.tsx";
import { ViewerHeader } from "../../../web/src/viewer/viewer-header.tsx";
import {
  AGENTS_DONE,
  AGENTS_IDLE,
  AGENTS_NEEDS_YOU,
  AGENTS_WORKING,
  APPROVAL,
  BOX_SPACES,
  DEPLOY_LINES,
  OMO_LINES,
  SPACES,
  TABS,
  VIEWER_PATH,
  VIEWER_ROOT,
  VIEWER_TEXT,
} from "./fixtures.ts";

const noop = () => undefined;

function SpaceLists() {
  return (
    <div className="flex flex-col gap-1 px-2">
      <MachineHeader name="studio" local state="this machine" tabs={5} connected onNewSpace={noop} />
      {SPACES.map((space) => (
        <SpaceRow key={space.id} space={space} selected={space.id === "api"} />
      ))}
      <MachineHeader name="build-box" local={false} state="connected" tabs={2} connected onNewSpace={noop} />
      {BOX_SPACES.map((space) => (
        <SpaceRow key={space.id} space={space} />
      ))}
    </div>
  );
}

function AgentLists() {
  return (
    <div className="flex flex-col gap-4 px-2 pt-4 pb-3">
      <SidebarSection title="Needs you" count={AGENTS_NEEDS_YOU.length} tone="text-status-blocked-text">
        {AGENTS_NEEDS_YOU.map((agent) => (
          <AgentRow key={agent.id} agent={agent} selected compactBlocked />
        ))}
      </SidebarSection>
      <SidebarSection title="Done" count={AGENTS_DONE.length} tone="text-status-done-text">
        {AGENTS_DONE.map((agent) => (
          <AgentRow key={agent.id} agent={agent} />
        ))}
      </SidebarSection>
      <SidebarSection title="Working" count={AGENTS_WORKING.length} tone="text-status-working-text">
        {AGENTS_WORKING.map((agent) => (
          <AgentRow key={agent.id} agent={agent} />
        ))}
      </SidebarSection>
      <SidebarSection title="Idle" count={AGENTS_IDLE.length}>
        {AGENTS_IDLE.map((agent) => (
          <AgentRow key={agent.id} agent={agent} />
        ))}
      </SidebarSection>
    </div>
  );
}

function Pane({ title, lines }: { readonly title: string; readonly lines: readonly TerminalLine[] }) {
  return (
    <section
      aria-label={`${title} terminal`}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card"
    >
      <TerminalPreview lines={lines} cursor label={`${title} output`} className="flex-1" />
    </section>
  );
}

/** The file the agent is changing, open read-only beside its terminal, as Files opens it. */
function ViewerPane() {
  return (
    <section
      aria-label="File viewer"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card"
    >
      <ViewerHeader
        kind="text"
        path={VIEWER_PATH}
        where={VIEWER_PATH}
        meta={null}
        place={{ root: VIEWER_ROOT, git: "M", on: "studio" }}
      />
      <TextView data={VIEWER_TEXT} />
    </section>
  );
}

/** The desktop workspace: spaces by machine, agents by state, a terminal beside a file viewer, and the status bar. */
export function DesktopView() {
  return (
    <div className="flex h-full overflow-hidden bg-background">
      <aside
        aria-label="Workspace"
        className="flex w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar"
      >
        <div className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-3.5">
          <span className="flex-1 text-[0.84rem] font-semibold text-sidebar-foreground">Doriterm</span>
          <IconButton label="Search" keys={["⌘", "P"]} icon={<Search />} />
          <IconButton label="Hide sidebar" keys={["⌘", "B"]} icon={<PanelLeft />} />
        </div>
        <ScrollArea slot="agents-list" className="flex-1">
          <SpaceLists />
          <AgentLists />
        </ScrollArea>
        <SidebarFooter>
          <SidebarFooterItem
            icon={<MonitorSmartphone aria-hidden />}
            label="Devices"
            count={{ value: 2, spoken: "2 machines" }}
          />
          <SidebarFooterItem icon={<Settings aria-hidden />} label="Settings" />
          <SidebarFooterItem icon={<Plus aria-hidden />} label="Connect a device" />
        </SidebarFooter>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabBar tabs={TABS} activeId="t1" newTabKeys={["⌘", "T"]} />
        <div className="flex min-h-0 flex-1 gap-2 p-2">
          <Pane title="OmO" lines={OMO_LINES} />
          <ViewerPane />
        </div>
        <StatusBar
          start={
            <>
              <StatusBarItem icon={<MonitorSmartphone aria-hidden />}>studio</StatusBarItem>
              <StatusBarItem icon={<Lock aria-hidden />}>relay, end-to-end encrypted</StatusBarItem>
              <StatusBarItem>
                5 terminals <span className="text-status-blocked-text">· 1 needs you</span>
              </StatusBarItem>
            </>
          }
          end={
            <StatusBarItem>
              <Kbd keys={["⌘", "⇧", "P"]} /> Commands
            </StatusBarItem>
          }
        />
      </div>
    </div>
  );
}

/** The phone terminal: the agent's output, its answer card under the output, and the key bar. */
export function PhoneView() {
  return (
    <div data-density="coarse" data-insets="phone" className="relative flex h-full min-h-0 flex-col bg-card text-base">
      <header className="box-content flex h-12 shrink-0 items-center gap-1 border-b border-border bg-chrome px-1.5 pt-(--safe-top)">
        <IconButton label="Back to agents" icon={<ChevronLeft />} size="md" />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h1 className="truncate text-base font-semibold text-foreground">deploy</h1>
          <StatusChip status="blocked" />
        </div>
        <IconButton label="Terminal actions" icon={<Ellipsis />} size="md" />
      </header>
      <TerminalPreview lines={DEPLOY_LINES} label="deploy output" className="min-h-0 flex-1 text-[0.75rem]" />
      <div className="flex shrink-0 flex-col items-center px-2 pb-2">
        <ApprovalBanner prompt={APPROVAL} state={{ kind: "waiting" }} className="w-full" />
      </div>
      <ExtraKeysBar className="pb-[calc(var(--safe-bottom)+0.25rem)]" />
      <span
        aria-hidden
        className="absolute bottom-2 left-1/2 h-1.5 w-32 -translate-x-1/2 rounded-full bg-foreground/80"
      />
    </div>
  );
}
