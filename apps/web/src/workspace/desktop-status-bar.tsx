import { terminalSpaceName } from "@doriface/protocol";
import { DEVICES_MOD } from "@doriface/protocol/layout";
import type { HcConnection } from "@doriface/client";
import { Button, Kbd, StatusBar, StatusBarItem } from "@doriface/ui";
import { Monitor } from "lucide-react";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { useMeshUplink } from "../mesh/use-mesh-uplink.ts";
import { useMachineLine } from "../terminal/use-machine-line.ts";
import { agentStatus, nextNeedingYou } from "./attention.ts";
import { machineOf, type Session } from "./model.ts";
import { HistoryGapStatus, UnsentStatus } from "./history-gap-status.tsx";
import { HostDownHelp } from "./host-down-help.tsx";
import { useMachineDownWhy } from "./machine-down.tsx";
import { MeshOfflineStatus, useMeshOffline } from "./mesh-offline-status.tsx";
import { useMeshRecovery } from "./mesh-recovery.ts";
import { useFocusedPanel } from "./focused-panel.ts";
import { useMachinesContext } from "./use-machines.ts";
import { reachableMachines } from "../devices/devices-model.ts";

/** The desktop shell's restart of this computer's host, read once: absent in a browser and in an older shell. */
const restartThisHost = desktopBridge()?.restartLocalHost;
import {
  ConnectedStatus,
  ConnectionPathItem,
  MachineLineStatus,
  MachineOfflineStatus,
  ReconnectStatus,
  useAwayShown,
  useConnectionNotice,
} from "./reconnect-status.tsx";

export interface DesktopStatusBarProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  /** The live terminals on reachable machines: what the bar counts. */
  readonly live: readonly Session[];
  /** False until the core has listed its terminals; the count would read 0 until then. */
  readonly loaded: boolean;
  readonly focusedAddress: string | null;
  readonly focusedTerminal: Session | undefined;
  /** The focused terminal's machine, else the connected core's. */
  readonly focusedMachine: string;
  /** Opens a terminal as the sidebar's row does. */
  readonly onOpen: (address: string) => void;
  readonly onPalette: () => void;
  /** A touch tablet's line, as the design photo draws it (#3319): the focused tab's pane count, and the key bar's note. */
  readonly tablet?: { readonly panes: number };
}

/** The desktop's footer: where the focused terminal is, how many there are and who needs you, and the palette. */
export function DesktopStatusBar(props: DesktopStatusBarProps) {
  const {
    connection,
    terminals,
    live,
    loaded,
    focusedAddress,
    focusedTerminal,
    focusedMachine,
    onOpen,
    onPalette,
    tablet,
  } = props;
  const paletteKeys = useActionKeys("app.palette");
  const blocked = live.filter((terminal) => agentStatus(terminal) === "blocked").length;
  const next = nextNeedingYou(terminals, focusedAddress);
  // Until the connection is back nothing is known to be missing yet: the bar says it reconnects, as the phone line does.
  const reconnecting = useConnectionNotice() !== null;
  const watched = focusedTerminal?.offline === true ? null : focusedAddress;
  // The focused terminal's machine past its grace: the bar says so, never the page's own Connected beside its name.
  const offline = focusedTerminal?.offline === true && focusedAddress !== null ? machineOf(focusedAddress) : undefined;
  const away = useAwayShown(useMachineLine(connection, watched ?? "", watched !== null));
  const awayWhy = useMachineDownWhy(connection, away ?? "");
  const uplink = useMeshUplink(connection);
  const meshOffline = useMeshOffline(uplink);
  const recovery = useMeshRecovery(uplink, meshOffline !== null && !reconnecting, restartThisHost);
  const { entries } = useMachinesContext();
  // With the Devices panel focused the place item says how many machines answer, as mockup 04's bar does (#3195).
  const reachable = useFocusedPanel() === DEVICES_MOD ? reachableMachines(entries).spoken : null;
  return (
    <StatusBar
      start={
        <>
          {/* A terminal on another machine shows its full hc address (build-box/t3): what hc commands take. */}
          {tablet === undefined || focusedTerminal === undefined ? null : (
            <StatusBarItem>{`${terminalSpaceName(focusedTerminal)} · ${machineOf(focusedTerminal.address) ?? focusedMachine}`}</StatusBarItem>
          )}
          <span data-status-machine className={tablet === undefined ? "flex min-w-0" : "hidden"}>
            <span className="sr-only">Machine: </span>
            <StatusBarItem icon={<Monitor aria-hidden />}>
              {reachable !== null
                ? reachable
                : focusedAddress !== null && machineOf(focusedAddress) !== undefined
                  ? focusedAddress
                  : focusedMachine}
            </StatusBarItem>
          </span>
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
          {loaded ? (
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
          ) : null}
          <ReconnectStatus />
          <HostDownHelp />
          {/* Past its grace the pane says the machine is offline in place, so the bar no longer says it reconnects. */}
          {reconnecting || away === null ? null : <MachineLineStatus machine={away} why={awayWhy} />}
          {offline === undefined ? null : <MachineOfflineStatus machine={offline} />}
          {/* One connection item at a time: the focused terminal's machine, when it is down, takes Connected's place, */}
          {/* and so does this machine's own host while the mesh cannot reach it (#2378). */}
          {away !== null || offline !== undefined ? null : meshOffline === null || reconnecting ? (
            <ConnectedStatus />
          ) : (
            <MeshOfflineStatus uplink={meshOffline} recovery={recovery} />
          )}
          {reconnecting ? null : <HistoryGapStatus address={focusedAddress} />}
          <UnsentStatus address={focusedAddress} />
          <ConnectionPathItem />
        </>
      }
      end={
        tablet !== undefined ? (
          <span className="text-xs text-muted-foreground">Key bar hides when a keyboard is attached</span>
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
