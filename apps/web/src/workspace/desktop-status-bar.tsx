import { machineOf, terminalSpaceName } from "@doriface/protocol";
import { DEVICES_MOD } from "@doriface/protocol/layout";
import type { HcConnection } from "@doriface/client";
import { Button, Kbd, StatusBar, StatusBarItem } from "@doriface/ui";
import { EndedStatus } from "./ended-status.tsx";
import { Keyboard, KeyboardOff, Monitor } from "lucide-react";
import { staysOnThisComputer } from "../connection/settings.ts";
import { useConnectionSettings } from "../connection/store.ts";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { useMeshUplink } from "../mesh/use-mesh-uplink.ts";
import { agentStatus, nextNeedingYou } from "./attention.ts";
import { type Session } from "./model.ts";
import { HistoryGapStatus, UnsentStatus } from "./history-gap-status.tsx";
import { LeadStatus } from "./lead-status.tsx";
import { HostDownHelp } from "./host-down-help.tsx";
import { useMachineDownWhy } from "./machine-down.tsx";
import { MeshOfflineStatus, useMeshOffline } from "./mesh-offline-status.tsx";
import { awaitingReplacementStatus, useMeshRecovery } from "./mesh-recovery.ts";
import { useFocusedPanel } from "./focused-panel.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { reachableMachines } from "../devices/devices-model.ts";
import { useCutOff } from "../roster/line-wait.ts";

import {
  ConnectedStatus,
  ConnectionPathItem,
  MachineLineStatus,
  MachineOfflineStatus,
  ReconnectStatus,
  useConnectionNotice,
  useMachineAway,
} from "./reconnect-status.tsx";
import { useMachineLine } from "../terminal/use-machine-line.ts";

/** The desktop shell's restart of this computer's host, read once: absent in a browser and in an older shell. */
const restartThisHost = desktopBridge()?.restartLocalHost;

export interface TabletStatus {
  readonly panes: number;
  /** Compact spacing for narrow medium-tier Split View / portrait viewports (600-1023 px). */
  readonly compact: boolean;
  readonly keybarShown: boolean;
  readonly externalKeyboard: boolean;
  readonly onToggleKeybar: () => void;
}

export interface DesktopStatusBarProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  /** The live terminals on reachable machines: what the bar counts. */
  readonly live: readonly Session[];
  /** False until the core has listed its terminals; the count would read 0 until then. */
  readonly loaded: boolean;
  readonly focusedAddress: string | null;
  readonly focusedTerminal: Session | undefined;
  /** The focused terminal's machine; undefined with nothing focused (#2531). */
  readonly focusedMachine: string | undefined;
  /** Opens a terminal as the sidebar's row does. */
  readonly onOpen: (address: string) => void;
  readonly onPalette: () => void;
  /** Tablet status bar controls: pane count, compact spacing, and interactive touch keybar toggle. */
  readonly tablet?: TabletStatus;
}

/** The desktop's footer: where the focused terminal is, how many there are and who needs you, where the lead is, and the palette. */
export function DesktopStatusBar(props: DesktopStatusBarProps) {
  const { tablet, onPalette, loaded } = props;
  const paletteKeys = useActionKeys("app.palette");
  return (
    <StatusBar
      {...(tablet?.compact === true ? { className: "gap-2 px-2.5 [&>div:first-child]:gap-2.5" } : {})}
      start={
        <>
          <WorkspacePlace {...props} />
          {loaded ? <TerminalCount {...props} /> : null}
          <LeadStatus terminals={props.terminals} focusedAddress={props.focusedAddress} onOpen={props.onOpen} />
          <EndedStatus />
          <ConnectionItems {...props} />
        </>
      }
      end={
        tablet !== undefined ? (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={tablet.keybarShown}
            aria-label={tablet.keybarShown ? "Hide key bar" : "Show key bar"}
            title={
              tablet.keybarShown
                ? "Hide touch key bar"
                : tablet.externalKeyboard
                  ? "External keyboard detected — show touch key bar"
                  : "Show touch key bar"
            }
            onClick={tablet.onToggleKeybar}
            className="h-5 shrink-0 gap-1 px-1.5 text-xs whitespace-nowrap text-muted-foreground"
          >
            {tablet.keybarShown ? (
              <KeyboardOff aria-hidden className="size-3.5" />
            ) : (
              <Keyboard aria-hidden className="size-3.5" />
            )}
            <span>Key bar</span>
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={onPalette}
            className="h-5 gap-1.5 px-1 text-xs text-muted-foreground"
          >
            {paletteKeys === undefined ? null : <Kbd keys={paletteKeys} />}
            Commands
          </Button>
        )
      }
    />
  );
}

function WorkspacePlace({ focusedAddress, focusedTerminal, focusedMachine, tablet }: DesktopStatusBarProps) {
  const { entries } = useMachinesContext();
  // With the Devices panel focused the place item says how many machines answer, as mockup 04's bar does (#3195).
  const cutOff = useCutOff();
  const reachable = useFocusedPanel() === DEVICES_MOD ? reachableMachines(entries, cutOff).spoken : null;
  const remoteAddress = focusedAddress !== null && machineOf(focusedAddress) !== undefined ? focusedAddress : null;
  return (
    <>
      {/* A terminal on another machine shows its full hc address (build-box/t3): what hc commands take. */}
      {tablet === undefined || focusedTerminal === undefined ? null : (
        <StatusBarItem>{`${terminalSpaceName(focusedTerminal)} · ${machineOf(focusedTerminal.address) ?? focusedMachine}`}</StatusBarItem>
      )}
      {reachable === null && focusedMachine === undefined ? null : (
        <span data-status-machine className={tablet === undefined ? "flex min-w-0" : "hidden"}>
          <span className="sr-only">Machine: </span>
          <StatusBarItem icon={<Monitor aria-hidden />}>{reachable ?? remoteAddress ?? focusedMachine}</StatusBarItem>
        </span>
      )}
      {focusedTerminal === undefined || tablet !== undefined ? null : (
        // The space gives way first, so a long name never pushes the terminal count out of the bar.
        <span data-status-space className="-ml-2.5 flex max-w-48 min-w-0 items-center gap-1.5">
          {/* One breadcrumb with the machine (#1456): the bar's gap closes up and a separator a reader skips joins them. */}
          <span aria-hidden data-status-place-separator="" className="shrink-0">
            ›
          </span>
          <span className="sr-only">Space: </span>
          <StatusBarItem>{terminalSpaceName(focusedTerminal)}</StatusBarItem>
        </span>
      )}
    </>
  );
}

function TerminalCount({ live, terminals, focusedAddress, tablet, onOpen }: DesktopStatusBarProps) {
  const blocked = live.filter((terminal) => agentStatus(terminal) === "blocked").length;
  const next = nextNeedingYou(terminals, focusedAddress);
  return (
    // The live count as a value, whatever the line's words (a tablet's counts panes): what a reader of the bar checks.
    <span data-terminal-count={live.length} className="flex shrink-0 items-center gap-1">
      <StatusBarItem>
        {tablet === undefined
          ? `${live.length} ${live.length === 1 ? "terminal" : "terminals"}`
          : `${tablet.panes} ${tablet.panes === 1 ? "pane" : "panes"}`}
      </StatusBarItem>
      {/* Beside the words, not inside their ellipsis box: the button's hit area would widen it (#1448). */}
      {next === null ? null : (
        <>
          <span aria-hidden>·</span>
          <Button
            variant="ghost"
            size="sm"
            title="Open the next terminal that needs you"
            onClick={() => onOpen(next)}
            className="h-5 px-1 text-xs text-status-blocked-text hover:text-status-blocked-text"
          >
            {blocked} needs you
          </Button>
        </>
      )}
    </span>
  );
}

function useStatusRecovery(connection: HcConnection, reconnecting: boolean) {
  const restart = staysOnThisComputer(useConnectionSettings()) ? restartThisHost : undefined;
  const uplink = useMeshUplink(connection, restart !== undefined && awaitingReplacementStatus(connection));
  const meshOffline = useMeshOffline(uplink);
  return useMeshRecovery(connection, uplink, meshOffline !== null && !reconnecting, restart);
}

function ConnectionItems({ connection, focusedTerminal, focusedAddress }: DesktopStatusBarProps) {
  // Until the connection is back nothing is known to be missing yet: the bar says it reconnects, as the phone line does.
  const reconnecting = useConnectionNotice() !== null;
  const watched = focusedTerminal?.offline === true ? null : focusedAddress;
  // The focused terminal's machine past its grace: the bar says so, never the page's own Connected beside its name.
  const offline = focusedTerminal?.offline === true && focusedAddress !== null ? machineOf(focusedAddress) : undefined;
  const away = useMachineAway(connection, watched ?? "", watched !== null);
  const awayWhy = useMachineDownWhy(connection, away?.machine ?? "");
  // Said as Reconnecting only once it has lasted; until then the bar says nothing, never that it is connected (#5314).
  const lineDown = useMachineLine(connection, watched ?? "", watched !== null) !== null;
  const recovery = useStatusRecovery(connection, reconnecting);
  return (
    <>
      {recovery.outage === null ? <ReconnectStatus /> : null}
      <HostDownHelp />
      {/* Past its grace the pane says the machine is offline in place, so the bar no longer says it reconnects. */}
      {reconnecting || away === null || watched === null ? null : (
        <MachineLineStatus away={away} why={awayWhy} address={watched} />
      )}
      {offline === undefined ? null : <MachineOfflineStatus machine={offline} />}
      {/* One connection item at a time: the focused terminal's machine, when it is down, takes Connected's place, */}
      {/* and so does this machine's own host while the mesh cannot reach it (#2378). */}
      {away !== null || offline !== undefined ? null : recovery.outage === null ? (
        lineDown ? null : (
          <ConnectedStatus />
        )
      ) : (
        <MeshOfflineStatus uplink={recovery.outage} recovery={recovery} />
      )}
      {reconnecting ? null : <HistoryGapStatus address={focusedAddress} />}
      <UnsentStatus address={focusedAddress} />
      <ConnectionPathItem />
    </>
  );
}
