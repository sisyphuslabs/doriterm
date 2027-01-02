import { machineOf } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import { ContextMenu } from "@doriface/ui";
import { SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import { ApprovalOverlay } from "../approval/approval-overlay.tsx";
import { RegionBoundary } from "../crash/region-boundary.tsx";
import { useTerminal } from "../roster/use-terminal.ts";
import type { TerminalEnd, TerminalEndFacts } from "../terminal/terminal-end.ts";
import type { TerminalPort } from "../terminal/terminal-port.ts";
import { TerminalView } from "../terminal/terminal-view.tsx";
import { KeepScreenOffline } from "./machine-offline.tsx";
import { isLead, type Session, terminalTitle } from "./model.ts";
import { picksPane } from "./pane-focus.ts";
import { PaneFrame, type PaneDriver, type PaneFrameActions } from "./pane-frame.tsx";
import { SessionMenuItems, useSessionMenuFocus } from "./session-menu.tsx";

export interface PaneProps extends PaneFrameActions {
  readonly connection: HcConnection;
  readonly terminal: Session;
  readonly focused: boolean;
  /** On screen: its tab is the selected one and no zoom hides it. A hidden tab's panes stay mounted. */
  readonly shown: boolean;
  /** This screen asked for this pane: its terminal takes the keyboard as it starts (#332). */
  readonly claimed: boolean;
  /** True when the tab holds more than one pane: unfocused-split-opacity dims only those, and each gets a header. */
  readonly split: boolean;
  readonly onFocus: () => void;
  readonly onEnd: (address: string, end: TerminalEnd, started: boolean, facts?: TerminalEndFacts) => void;
  /** The view showed that its program had already ended when it attached: there is no terminal left to type into. */
  readonly onEnded: (address: string, pid: number | null) => void;
  /** The view's input path, for input from outside the pane (dictation); null once the view unmounts. */
  readonly onPort: (port: TerminalPort | null) => void;
  /** Docked under the terminal, inside the card: the voice strip while this pane is dictated into. */
  readonly dock?: ReactNode;
  readonly driver?: PaneDriver | null;
}

/**
 * A terminal in its pane frame. A tab's only pane has no title bar: its tab names it, the status bar says where it runs,
 * and the tab strip carries its session actions. Inside a split the frame's header names its terminal.
 */
export function Pane(props: PaneProps) {
  const {
    connection,
    terminal,
    focused,
    shown,
    claimed,
    split,
    zoomed,
    onFocus,
    onEnd,
    onEnded,
    onPort,
    dock,
    onSplit,
    onZoom,
    onClose,
    onGrab,
  } = props;
  const sessionMenuFocus = useSessionMenuFocus();
  // The title as it stands: the list this pane came from changes only with the terminals' shape (#2607). A pane in a
  // hidden tab or behind a zoom draws nothing for a new title, and shows the title it has now when it is shown.
  const title = useTerminal(connection, terminal.address, terminalTitle, shown) ?? terminalTitle(terminal);
  const machine = machineOf(terminal.address);
  // A restarted program (a kept terminal's loss) has a new pid: its view attaches to it afresh.
  const view = (below: ReactNode) => (
    <TerminalView
      key={terminal.pid ?? undefined}
      connection={connection}
      address={terminal.address}
      pid={terminal.pid ?? null}
      live={terminal.state === "live"}
      focused={focused}
      claimed={claimed}
      label={`${title} output`}
      onEnd={onEnd}
      onEnded={() => onEnded(terminal.address, terminal.pid ?? null)}
      onPort={onPort}
      below={below}
    />
  );
  return (
    <PaneFrame
      kind="terminal"
      machine={machine}
      title={title}
      icon={<SquareTerminal aria-hidden className="size-3.5 shrink-0" />}
      lead={isLead(terminal)}
      label={`${title} terminal`}
      focused={focused}
      split={split}
      zoomed={zoomed}
      onSplit={onSplit}
      onZoom={onZoom}
      onClose={onClose}
      onGrab={onGrab}
      driver={props.driver ?? null}
      onFocusCapture={(event) => {
        const starting = event.target instanceof Element && event.target.closest('[data-ready="false"]') !== null;
        if (picksPane(starting, focused)) onFocus();
      }}
      className="[&_.wterm]:transition-opacity [&_.wterm]:duration-(--duration-color)"
      header={(header) => (
        <ContextMenu
          // A split pane's header names its session, so its right-click opens the session's menu (#699), and a dialog an
          // item opened keeps the keyboard as the "..." menu leaves it (#590, #2362).
          popupRef={sessionMenuFocus.popupRef}
          finalFocus={sessionMenuFocus.finalFocus}
          trigger={header}
        >
          <SessionMenuItems address={terminal.address} />
        </ContextMenu>
      )}
    >
      {/* The terminal's own box: the answer to a waiting agent sits under its output, inside it (#3184). */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <RegionBoundary
          region={`pane:${terminal.address}`}
          title="This terminal could not be drawn"
          detail="The program keeps running on the host."
        >
          <KeepScreenOffline
            address={terminal.address}
            machine={machine}
            offline={terminal.offline === true}
            shown={shown}
          >
            {terminal.offline === true && machine === undefined ? (
              view(null)
            ) : (
              <ApprovalOverlay connection={connection} terminal={terminal} output={view} />
            )}
          </KeepScreenOffline>
        </RegionBoundary>
      </div>
      {dock}
    </PaneFrame>
  );
}
