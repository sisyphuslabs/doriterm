import type { HcConnection } from "@doriface/client";
import type { Axis } from "@doriface/protocol/layout";
import type { PaneGrant } from "../browser/use-agent-grant.ts";
import type { JsonObject } from "@doriface/protocol";
import { memo, useCallback, useRef, useState, type ReactNode } from "react";
import type { TerminalEnd, TerminalEndFacts } from "../terminal/terminal-end.ts";
import type { Session } from "./model.ts";
import { Pane } from "./pane.tsx";
import { PaneFrame } from "./pane-frame.tsx";
import { paneKindOf, type PanelActions } from "./pane-kinds.tsx";
import type { PaneSends } from "./pane-sends.ts";
import { usePaneMotion } from "./pane-motion.ts";
import type { Bump } from "./use-pane-moves.ts";

/** What a pane asks of its tab beyond what its kind's body asks: its frame's verbs and its terminal's ends. */
export interface PaneActions extends PanelActions {
  readonly focus: (tab: string, pane: string) => void;
  readonly split: (axis: Axis, tab: string, pane: string) => void;
  readonly zoom: (tab: string, pane: string) => void;
  readonly close: (address: string) => void;
  readonly end: (address: string, end: TerminalEnd, started: boolean, facts?: TerminalEndFacts) => void;
  readonly ended: (address: string, pid: number | null) => void;
}

export interface PaneSlotProps {
  readonly connection: HcConnection;
  /** The machine whose layout document holds this pane, as this core names it; null for this core's own. */
  readonly machine: string | null;
  readonly tab: string;
  readonly pane: string;
  /** herdr-app's panel this pane shows instead of a terminal, or null. */
  readonly mod: string | null;
  /** The panel's own state (`content.props`), e.g. a viewer's path and machine. */
  readonly props: JsonObject | null;
  readonly terminal: Session | undefined;
  readonly split: boolean;
  readonly focused: boolean;
  /** On screen: its tab is the selected one and no zoom hides it. */
  readonly shown: boolean;
  /** This screen asked for this pane: its terminal takes the keyboard as it starts (#332). */
  readonly claimed: boolean;
  readonly zoomed: boolean;
  readonly actions: PaneActions;
  readonly sends: PaneSends;
  readonly dock: ReactNode;
  readonly onGrab: Parameters<typeof Pane>[0]["onGrab"];
  /** An agent's request to drive this browser pane, from the machine's `doriterm.ui` (#3207). */
  readonly grant?: PaneGrant | null;
  /** An agent's hand-over of this browser pane to the person, as its hold carries it (#5510). */
  readonly given?: JsonObject | null;
  /** The agent driving this pane, by the name its hold gives, whatever the pane shows; null when the person drives it. */
  readonly driver?: string | null;
}

function PaneSlot(props: PaneSlotProps) {
  const {
    connection,
    machine,
    tab,
    pane,
    mod,
    props: panel,
    terminal,
    split,
    focused,
    shown,
    claimed,
    zoomed,
    actions,
    sends,
    dock,
    onGrab,
    grant = null,
    given = null,
    driver: driverName = null,
  } = props;
  const [yours, onTurn] = useState(false);
  const onTakeBack = useCallback(() => actions.takeBack(tab, pane), [actions, tab, pane]);
  const driver = driverName === null ? null : { name: driverName, onTakeBack };
  const onFocus = useCallback(() => actions.focus(tab, pane), [actions, tab, pane]);
  const onSplit = useCallback((axis: Axis) => actions.split(axis, tab, pane), [actions, tab, pane]);
  const onZoom = useCallback(() => actions.zoom(tab, pane), [actions, tab, pane]);
  const address = terminal?.address;
  const onClose = useCallback(() => (address === undefined ? undefined : actions.close(address)), [actions, address]);
  if (terminal !== undefined) {
    return (
      <Pane
        connection={connection}
        terminal={terminal}
        focused={focused}
        shown={shown}
        claimed={claimed}
        split={split}
        onFocus={onFocus}
        onEnd={actions.end}
        zoomed={zoomed}
        onSplit={onSplit}
        onZoom={onZoom}
        onClose={onClose}
        onEnded={actions.ended}
        onPort={sends.onPort(terminal.address)}
        dock={dock}
        onGrab={onGrab}
        driver={driver}
      />
    );
  }
  if (mod === null)
    return (
      <section
        aria-label="Starting terminal"
        data-focused={focused}
        tabIndex={-1}
        onFocus={onFocus}
        className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center rounded-workspace border border-border bg-card p-4 text-center text-sm text-muted-foreground"
      >
        <p className="max-w-measure">Waiting for this terminal to start…</p>
      </section>
    );
  const take = (): void => {
    if (!focused) onFocus();
  };
  const ctx = {
    connection,
    machine,
    tab,
    pane,
    mod,
    props: panel,
    shown,
    titled: split,
    actions,
    sends,
    grant,
    given,
    onTurn,
    focus: take,
  };
  const kind = paneKindOf(mod, panel);
  const Icon = kind.icon;
  return (
    <PaneFrame
      kind={kind.id}
      title={kind.title(mod, panel)}
      icon={<Icon aria-hidden className="size-3.5 shrink-0" />}
      focused={focused}
      split={split}
      zoomed={zoomed}
      onSplit={onSplit}
      onZoom={onZoom}
      onClose={() => actions.closePanel(tab, pane)}
      onGrab={onGrab}
      driver={driver}
      yours={yours}
      onFocusCapture={take}
      onPointerDownCapture={take}
    >
      {kind.body(ctx)}
    </PaneFrame>
  );
}

export interface PlacedPaneProps extends PaneSlotProps {
  /** Its rectangle in the tab's box; all zero while a zoom hides it. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The box all panes are laid out in: when it changes (a window resize) panes take their place without motion. */
  readonly frame: string;
  readonly grow: "row" | "column" | null;
  readonly bump: Bump | null;
  readonly hidden: boolean;
}

/**
 * One pane of a tab, placed by its rectangle. Every tab stays mounted, hidden ones included, so a terminal event that
 * rendered every pane cost each event as many renders as the core has terminals in tabs (#2086). Its props are plain
 * values, the pane's own terminal and callbacks that never change, so a pane renders again only when something it shows
 * or where it sits changed.
 */
export const PlacedPane = memo(function PlacedPane(props: PlacedPaneProps) {
  const { x, y, width, height, frame, grow, bump, hidden, ...slot } = props;
  const ref = useRef<HTMLDivElement>(null);
  // Its tab is in view: a tab not in view is laid out unzoomed (split-panes.tsx), so only a zoom in the tab in view hides
  // a pane.
  const tabShown = slot.shown || hidden;
  usePaneMotion(ref, { rect: { x, y, width, height }, frame, grow, bump, tabShown });
  return (
    <div
      ref={ref}
      hidden={hidden}
      data-pane={slot.pane}
      className="absolute flex"
      style={{ left: x, top: y, width, height }}
    >
      <PaneSlot {...slot} />
    </div>
  );
});
