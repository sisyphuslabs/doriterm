import { useMachineName } from "../connection/attached-name.ts";
import type { HcConnection } from "@doriface/client";
import { Button, IconButton, ScrollArea, StatusBar, StatusBarItem, type Waiting } from "@doriface/ui";
import { History, Monitor, Plus } from "lucide-react";
import { connectionStore } from "../connection/store.ts";
import { NEW_TAB } from "../keys/actions.ts";
import { FirstRunGuideCard } from "../pair/first-run-guide-card.tsx";
import { AgentLists, PhoneSpaceLists } from "./agent-lists.tsx";
import { LayoutUnread } from "./layout-unread.tsx";
import { useKeptScroll } from "./kept-scroll.ts";
import { onlyThisMachine } from "../roster/machine-entries.ts";
import type { Session } from "./model.ts";
import { PhoneEmpty } from "./phone-empty.tsx";
import { PhoneJumpField } from "./phone-jump-field.tsx";
import { PhoneListLoading } from "./phone-loading.tsx";
import { PhoneRootHeader } from "./phone-root-header.tsx";
import type { PhoneSection } from "./phone-route.ts";
import { PhoneSettingsButton, PhoneTabBar } from "./phone-tab-bar.tsx";
import { EndedLine } from "./ended-line.tsx";
import { ConnectionLine } from "./reconnect-status.tsx";
import { RovingLists } from "./roving-lists.tsx";
import type { MachineIds } from "../layout/tab-keys.ts";
import { TerminalsLoadError } from "./terminals-load-error.tsx";
import { restorable } from "../sessions/restorable.ts";
import { UpdateBannerSlot } from "../update/update-banner-slot.tsx";
import { useMachinesContext } from "../roster/use-machines.ts";
import type { UnreadLayout } from "./use-layout-docs.ts";

/** The lists this screen draws; Devices and Sessions are panes, drawn in the phone's pane frame (phone-pane-screen.tsx). */
const PHONE_TITLE: Readonly<Partial<Record<PhoneSection, string>>> = { agents: "Agents", spaces: "Spaces" };

export interface PhoneListScreenProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  readonly ids: MachineIds;
  readonly section: PhoneSection;
  readonly onSection: (section: PhoneSection) => void;
  readonly onOpen: (address: string) => void;
  readonly onNew: () => void;
  readonly newWaiting: Waiting | null;
  readonly onPalette: () => void;
  /** The list's search: it narrows the list in place and survives opening a terminal and coming Back. */
  readonly query: string;
  readonly onQuery: (query: string) => void;
  /** Rendered inside a shared Home tab frame that owns the viewport height and persistent PhoneTabBar (#3550). */
  readonly embedded?: boolean;
  /** Connected machines whose saved tabs could not be read, and why (#2446, #5378). */
  readonly unread: readonly UnreadLayout[];
}

/** The phone's first screen: the list its bottom tab bar picks (Agents or Spaces), under its header. */
export function PhoneListScreen(props: PhoneListScreenProps) {
  const {
    connection,
    terminals,
    ids,
    section,
    onSection,
    onOpen,
    onNew,
    onPalette,
    query,
    onQuery,
    embedded = false,
    unread,
  } = props;
  const attachedName = useMachineName(connection);
  const machines = useMachinesContext();
  // An unanswered list is not an empty one: the empty state waits for the core's first answer (#797).
  const live = machines.terminalsLoaded
    ? terminals.filter((entry) => entry.state === "live").map((entry) => entry.address)
    : [];
  const empty = machines.terminalsLoaded && live.length === 0;
  // Back brings the list back where it was, not at the top (#1553). Agents and Spaces scroll in the same frame: each
  // keeps its own place, by its section (#1553).
  const listViewport = useKeptScroll(section, machines.terminalsLoaded);
  // The restart badge in the header leads to Sessions; it shows only when a restart left something to restore.
  const restorableCount = restorable(terminals).length;
  return (
    <div
      className={
        embedded
          ? "flex min-h-0 flex-1 flex-col bg-sidebar"
          : "flex h-dvh min-h-0 min-w-0 flex-col bg-sidebar pr-(--safe-right) pl-(--safe-left)"
      }
    >
      <PhoneRootHeader title={PHONE_TITLE[section] ?? ""}>
        {section === "agents" && restorableCount > 0 ? (
          <Button variant="secondary" className="h-11 rounded-full" onClick={() => onSection("sessions")}>
            <History aria-hidden className="size-4" />
            {`${restorableCount} to restore`}
          </Button>
        ) : null}
        <IconButton
          label={NEW_TAB.label}
          icon={<Plus />}
          size="md"
          className="rounded-full bg-selected"
          waiting={props.newWaiting}
          onClick={onNew}
        />
        <PhoneSettingsButton />
      </PhoneRootHeader>
      <UpdateBannerSlot />
      <ConnectionLine />
      <EndedLine />
      {/* The page's one main landmark: the list, under the header (#1378). */}
      <main className="flex min-h-0 flex-1 flex-col">
        <ScrollArea slot="agents-list" className="flex-1" viewportRef={listViewport}>
          <FirstRunGuideCard listVisible live={live} ids={ids} onNew={onNew} waiting={props.newWaiting} />
          {section === "spaces" ? (
            <>
              <LayoutUnread unread={unread} />
              <RovingLists>
                <PhoneSpaceLists onOpen={onOpen} />
              </RovingLists>
            </>
          ) : (
            <PhoneAgents
              terminals={terminals}
              host={attachedName}
              empty={empty}
              onNew={onNew}
              newWaiting={props.newWaiting}
              onOpen={onOpen}
              query={query}
              onQuery={onQuery}
              onPalette={onPalette}
            />
          )}
        </ScrollArea>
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
                {connectionStore.settings.mode === "relay" ? "Relay" : "Loopback"}
              </StatusBarItem>
            </>
          }
        />
      ) : null}
      {embedded ? null : <PhoneTabBar section={section} terminals={terminals} onSection={onSection} />}
    </div>
  );
}

type PhoneAgentsProps = Pick<
  PhoneListScreenProps,
  "terminals" | "onNew" | "newWaiting" | "onOpen" | "query" | "onQuery" | "onPalette"
> & {
  readonly host: string;
  readonly empty: boolean;
};

function PhoneAgents({
  terminals,
  host,
  empty,
  onNew,
  newWaiting,
  onOpen,
  query,
  onQuery,
  onPalette,
}: PhoneAgentsProps) {
  const machines = useMachinesContext();
  if (!machines.terminalsLoaded) {
    return machines.terminalsError !== null ? (
      <TerminalsLoadError cause={machines.terminalsError} onRetry={machines.retryTerminals} />
    ) : (
      <PhoneListLoading />
    );
  }
  return (
    <>
      <PhoneJumpField query={query} onQuery={onQuery} onPalette={onPalette} />
      {empty ? (
        <PhoneEmpty host={host} onNew={onNew} waiting={newWaiting} onConnect={() => machines.openConnect()} />
      ) : null}
      {empty && onlyThisMachine(machines.entries) ? null : (
        <RovingLists>
          <AgentLists terminals={terminals} active={null} onOpen={onOpen} heading={false} query={query} />
        </RovingLists>
      )}
    </>
  );
}
