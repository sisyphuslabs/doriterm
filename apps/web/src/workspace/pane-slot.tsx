import type { HcConnection } from "@doriface/client";
import { DEVICES_MOD, type Axis } from "@doriface/protocol/layout";
import { readViewerState } from "@doriface/protocol/panels";
import { Button } from "@doriface/ui";
import { DevicesHub } from "../devices/devices-hub.tsx";
import { PANEL_MODS } from "@doriface/protocol/panels";
import { SessionsPanel } from "../sessions/sessions-panel.tsx";
import { ViewerPane } from "../viewer/viewer-pane.tsx";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { BrowserPane } from "../browser/browser-pane.tsx";
import type { PaneGrant } from "../browser/use-agent-grant.ts";
import { readBrowserZoom, type BrowserEndpoint } from "@doriface/protocol/panels";
import { viewerKindOfMod } from "../viewer/viewer-kind.ts";
import { CHANGES_MOD } from "../changes/changes-kind.ts";
import { DiffPane } from "../changes/diff-pane.tsx";
import type { JsonObject } from "@doriface/protocol";
import type { Panels } from "./use-panels.ts";
import { memo, useCallback, useRef, type ReactNode } from "react";
import type { TerminalEnd } from "../terminal/terminal-end.ts";
import type { Session } from "./model.ts";
import { Pane } from "./pane.tsx";
import type { PaneSends } from "./pane-sends.ts";
import { usePaneMotion } from "./pane-motion.ts";
import type { Bump } from "./use-pane-moves.ts";

/** What a pane asks of its tab, by tab key and pane id: one object for every pane, the same on every render. */
export interface PaneActions {
  readonly focus: (tab: string, pane: string) => void;
  readonly split: (axis: Axis, tab: string, pane: string) => void;
  readonly zoom: (tab: string, pane: string) => void;
  readonly close: (address: string) => void;
  readonly closePanel: (tab: string, pane: string) => void;
  readonly setPanelProps: (tab: string, pane: string, props: JsonObject) => void;
  /** Edits one machine's layout document (undefined: this one), as a restore puts a terminal back in its pane. */
  /** Shows a terminal in the layout, its own tab or the one already showing it (Sessions' Show). */
  readonly show: (address: string) => void;
  /** The name of the space whose tab shows this terminal, as the sidebar lists it; undefined when no tab shows it. */
  readonly spaceOf: (address: string) => string | undefined;
  /** Where a terminal sits in its machine's layout, in words ("was in tab api, left half"); undefined when shown nowhere. */
  readonly placeOf: (address: string) => string | undefined;
  readonly editLayout: (machine: string | undefined, edit: (doc: JsonObject) => JsonObject | null) => Promise<unknown>;
  /** Opens a panel (a viewer, say) beside the focused pane, as the Files tab does. */
  readonly openPanel: Panels["openPanel"];
  /** Answers an agent's grant on a browser pane with where this app listens for it (#3207). */
  readonly answerGrant: (tab: string, pane: string, key: string, endpoint: BrowserEndpoint) => void;
  /** The person takes a browser pane back from the agent driving it. */
  readonly takeBack: (tab: string, pane: string) => void;
  readonly end: (address: string, end: TerminalEnd) => void;
  readonly ended: (address: string, pid: number | null) => void;
}

export interface PaneSlotProps {
  readonly connection: HcConnection;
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
}

function PaneSlot(props: PaneSlotProps) {
  const {
    connection,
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
  } = props;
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
      />
    );
  }
  if (mod === DEVICES_MOD) return <DevicesHub />;
  if (mod === PANEL_MODS.sessions) {
    const host = { ...actions, typeWhenShown: sends.typeWhenShown };
    return <SessionsPanel connection={connection} host={host} />;
  }
  const page = panel?.["url"];
  if (mod === BROWSER_MOD && typeof page === "string") {
    return (
      <BrowserPane
        id={`${tab}/${pane}`}
        url={page}
        via={typeof panel?.["via"] === "string" ? panel["via"] : null}
        zoom={readBrowserZoom(panel?.["zoom"])}
        shown={shown}
        onNavigated={(url) => actions.setPanelProps(tab, pane, { url })}
        onClose={() => actions.closePanel(tab, pane)}
        grant={grant}
        onGranted={(key, endpoint) => actions.answerGrant(tab, pane, key, endpoint)}
        onTakeBack={() => actions.takeBack(tab, pane)}
      />
    );
  }
  const folder = panel?.["folder"];
  const changed = panel?.["path"];
  if (mod === CHANGES_MOD && typeof folder === "string" && typeof changed === "string") {
    const on = panel?.["on"];
    return (
      <DiffPane
        connection={connection}
        folder={folder}
        path={changed}
        on={typeof on === "string" ? on : null}
        mode={panel?.["mode"] === "split" ? "split" : "inline"}
        onMode={(mode) => actions.setPanelProps(tab, pane, { mode })}
        wrap={panel?.["wrap"] !== false}
        onWrap={(wrap) => actions.setPanelProps(tab, pane, { wrap })}
        openPanel={actions.openPanel}
      />
    );
  }
  if (mod === CHANGES_MOD && typeof folder === "string") {
    return (
      <section
        aria-label="Changes panel"
        className="flex min-h-0 min-w-0 flex-1 items-center justify-center rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground"
      >
        <p>Pick a file in Changes to see its diff.</p>
      </section>
    );
  }
  const viewer = mod === null ? null : viewerKindOfMod(mod);
  const path = panel?.["path"];
  if (viewer !== null && typeof path === "string") {
    const on = panel?.["on"];
    return (
      <ViewerPane
        connection={connection}
        kind={viewer}
        path={path}
        on={typeof on === "string" ? on : null}
        control={{ state: readViewerState(panel), onChange: (patch) => void actions.setPanelProps(tab, pane, patch) }}
        onClose={() => actions.closePanel(tab, pane)}
      />
    );
  }
  // A panel this build cannot draw is kept in the document (another client wrote it); it says whose it is (#3091).
  const text =
    mod === null
      ? "Waiting for this terminal to start…"
      : mod.startsWith("doriterm.")
        ? `This version of Doriterm can't show the ${mod.slice("doriterm.".length)} panel. Update Doriterm, or open it on another device.`
        : `herdr-app's ${mod} panel opens in herdr-app.`;
  return (
    <section
      aria-label={mod === null ? "Starting terminal" : `${mod} panel`}
      data-focused={focused}
      tabIndex={-1}
      onFocus={onFocus}
      className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-border bg-card p-4 text-center text-sm text-muted-foreground"
    >
      <p className="max-w-measure">{text}</p>
      {mod === null ? null : (
        <Button size="sm" onClick={() => actions.closePanel(tab, pane)}>
          Close panel
        </Button>
      )}
    </section>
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
  usePaneMotion(ref, { rect: { x, y, width, height }, frame, grow, bump });
  return (
    <div ref={ref} hidden={hidden} className="absolute flex" style={{ left: x, top: y, width, height }}>
      <PaneSlot {...slot} />
    </div>
  );
});
