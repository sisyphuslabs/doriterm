import { MonitorSmartphone, PanelLeft, Plus, Search, Settings } from "lucide-react";
import {
  AgentRow,
  IconButton,
  MachineHeader,
  ScrollArea,
  SidebarFooter,
  SidebarFooterItem,
  SidebarSection,
  SpaceRow,
  type Agent,
  type Space,
} from "@doriface/ui";

const noop = () => undefined;

const GROUPS = [
  { status: "blocked", title: "Needs you", tone: "text-status-blocked-text" },
  { status: "done", title: "Done", tone: "text-status-done-text" },
  { status: "working", title: "Working", tone: "text-status-working-text" },
  { status: "idle", title: "Idle", tone: "" },
] as const;

export interface SidebarMachine {
  readonly name: string;
  readonly local: boolean;
  readonly spaces: readonly Space[];
}

/** The app's sidebar: spaces under their machine, agents in the order Needs you, Done, Working, Idle, the footer. */
export function Sidebar({
  machines,
  agents,
  selectedSpace,
  selectedAgent,
}: {
  readonly machines: readonly SidebarMachine[];
  readonly agents: readonly Agent[];
  readonly selectedSpace: string;
  readonly selectedAgent?: string;
}) {
  return (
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
        <div className="flex flex-col gap-1 px-2">
          {machines.map((machine) => (
            <div key={machine.name} className="flex flex-col gap-1">
              <MachineHeader
                name={machine.name}
                local={machine.local}
                state={machine.local ? "this machine" : "connected"}
                tabs={machine.spaces.reduce((sum, space) => sum + space.tabs, 0)}
                connected
                onNewSpace={noop}
              />
              {machine.spaces.map((space) => (
                <SpaceRow key={space.id} space={space} selected={space.id === selectedSpace} />
              ))}
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-4 px-2 pt-4 pb-3">
          {GROUPS.map((group) => {
            const rows = agents.filter((agent) => agent.status === group.status);
            return rows.length === 0 ? null : (
              <SidebarSection key={group.status} title={group.title} count={rows.length} tone={group.tone}>
                {rows.map((agent) => (
                  <AgentRow key={agent.id} agent={agent} selected={agent.id === selectedAgent} compactBlocked />
                ))}
              </SidebarSection>
            );
          })}
        </div>
      </ScrollArea>
      <SidebarFooter>
        <SidebarFooterItem
          icon={<MonitorSmartphone aria-hidden />}
          label="Devices"
          count={{ value: machines.length, spoken: `${machines.length} machines` }}
        />
        <SidebarFooterItem icon={<Settings aria-hidden />} label="Settings" />
        <SidebarFooterItem icon={<Plus aria-hidden />} label="Connect a device" />
      </SidebarFooter>
    </aside>
  );
}
