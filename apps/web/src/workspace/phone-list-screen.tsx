import type { HcConnection } from "@doriface/client";
import { IconButton, ScrollArea, SegmentedControl, StatusBar, StatusBarItem } from "@doriface/ui";
import { Monitor, Plus } from "lucide-react";
import { connectionStore } from "../connection/store.ts";
import { DevicesHub } from "../devices/devices-hub.tsx";
import { NEW_TAB } from "../keys/actions.ts";
import { FirstRunGuideCard } from "../pair/first-run-guide-card.tsx";
import { AgentLists, PhoneSpaceLists } from "./agent-lists.tsx";
import { useKeptScroll } from "./kept-scroll.ts";
import { onlyThisMachine } from "./machines.ts";
import type { Session } from "./model.ts";
import { PhoneEmpty } from "./phone-empty.tsx";
import { PhoneJumpField } from "./phone-jump-field.tsx";
import { PhoneListLoading } from "./phone-loading.tsx";
import { isTerminalsSection, type PhoneSection } from "./phone-route.ts";
import { PhoneSettingsButton, PhoneTabBar } from "./phone-tab-bar.tsx";
import { ConnectionLine, ConnectionPathItem, ReconnectStatus } from "./reconnect-status.tsx";
import { RovingLists } from "./roving-lists.tsx";
import type { MachineIds } from "./tab-keys.ts";
import { TerminalsLoadError } from "./terminals-load-error.tsx";
import { useMachinesContext } from "./use-machines.ts";

const PHONE_TITLE: Readonly<Record<PhoneSection, string>> = {
  agents: "Agents",
  spaces: "Spaces",
  files: "Files",
  changes: "Changes",
  devices: "Devices",
};

/** What Files and Changes say over the spaces to pick from, when no space has been opened on this phone yet. */
const PICK: Partial<Record<PhoneSection, string>> = {
  files: "Pick a space to browse its folder.",
  changes: "Pick a space to review and commit its changes.",
};

export interface PhoneListScreenProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  readonly ids: MachineIds;
  readonly section: PhoneSection;
  readonly onSection: (section: PhoneSection) => void;
  readonly onOpen: (address: string) => void;
  readonly onNew: () => void;
  readonly newDisabled: boolean;
  readonly onPalette: () => void;
  /** The list's search: it narrows the list in place and survives opening a terminal and coming Back. */
  readonly query: string;
  readonly onQuery: (query: string) => void;
}

/** The phone's first screen: the list its bottom tab bar picks (Agents, Spaces or Devices), under its header. */
export function PhoneListScreen(props: PhoneListScreenProps) {
  const { connection, terminals, ids, section, onSection, onOpen, onNew, onPalette, query, onQuery } = props;
  const machines = useMachinesContext();
  // An unanswered list is not an empty one: the empty state waits for the core's first answer (#797).
  const live = machines.terminalsLoaded
    ? terminals.filter((entry) => entry.state === "live").map((entry) => entry.address)
    : [];
  const empty = machines.terminalsLoaded && live.length === 0;
  // Back brings the list back where it was, not at the top (#1553). Agents and Spaces scroll in the same frame: each
  // keeps its own place, by its section (#1553).
  const listViewport = useKeptScroll(section, machines.terminalsLoaded);
  return (
    <div className="flex h-dvh min-h-0 min-w-0 flex-col bg-sidebar pr-(--safe-right) pl-(--safe-left)">
      <header
        data-titlebar
        data-phone-top
        className="flex h-[calc(3.75rem+var(--safe-top))] shrink-0 items-center gap-2 bg-sidebar pt-(--safe-top) pr-4 pl-[var(--titlebar-inset-start,1rem)]"
      >
        <h1 className="flex-1 text-2xl font-bold tracking-tight text-foreground">{PHONE_TITLE[section]}</h1>
        <IconButton
          label={NEW_TAB.label}
          icon={<Plus />}
          size="md"
          className="rounded-full bg-selected"
          disabled={props.newDisabled}
          onClick={onNew}
        />
        <PhoneSettingsButton />
      </header>
      <ConnectionLine />
      {isTerminalsSection(section) ? (
        <div className="shrink-0 px-4 pb-2">
          <SegmentedControl
            label="Terminals by"
            value={section}
            onValueChange={onSection}
            options={[
              { value: "agents", label: "Agents" },
              { value: "spaces", label: "Spaces" },
            ]}
          />
        </div>
      ) : null}
      {/* The page's one main landmark: the list, under the header (#1378). */}
      <main className="flex min-h-0 flex-1 flex-col">
        {section === "devices" ? (
          <DevicesHub heading={false} />
        ) : (
          <ScrollArea slot="agents-list" className="flex-1" viewportRef={listViewport}>
            <FirstRunGuideCard listVisible live={live} ids={ids} onNew={onNew} />
            {PICK[section] === undefined ? null : (
              <p className="px-4 pb-2 text-sm text-muted-foreground">{PICK[section]}</p>
            )}
            {section !== "agents" ? (
              <RovingLists>
                <PhoneSpaceLists onOpen={onOpen} />
              </RovingLists>
            ) : machines.terminalsLoaded ? (
              <>
                {/* The jump field is always at the top (P1) and searches the list in place; the palette is at its end. */}
                <PhoneJumpField query={query} onQuery={onQuery} onPalette={onPalette} />
                {empty ? (
                  <PhoneEmpty
                    host={connection.hello.core.name}
                    onNew={onNew}
                    onConnect={() => machines.openConnect()}
                  />
                ) : null}
                {empty && onlyThisMachine(machines.entries) ? null : (
                  <RovingLists>
                    <AgentLists terminals={terminals} active={null} onOpen={onOpen} heading={false} query={query} />
                  </RovingLists>
                )}
              </>
            ) : machines.terminalsError !== null ? (
              <TerminalsLoadError cause={machines.terminalsError} onRetry={machines.retryTerminals} />
            ) : (
              <PhoneListLoading />
            )}
          </ScrollArea>
        )}
      </main>
      {/*
        The machines' list carries how this device reaches them: the core, the path (Relay or Direct) and a reconnect in
        progress. The agents list leaves that to the connection line under its header.
      */}
      {section === "spaces" ? (
        <StatusBar
          start={
            <>
              <StatusBarItem icon={<Monitor aria-hidden />}>
                {`${connection.hello.core.name} · ${connectionStore.settings.mode === "relay" ? "relay" : "loopback"}`}
              </StatusBarItem>
              <ConnectionPathItem />
              <ReconnectStatus compact />
            </>
          }
        />
      ) : null}
      <PhoneTabBar section={section} terminals={terminals} onSection={onSection} />
    </div>
  );
}
