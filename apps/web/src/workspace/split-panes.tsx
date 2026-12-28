import type { HcConnection } from "@doriface/client";
import type { JsonObject } from "@doriface/protocol";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { type Axis, type Node, nodeAt, pathTo, resizeAt } from "@doriface/protocol/layout";
import { dropPreview } from "../layout/drop-zone.ts";
import { arrangeOnHinge, hingeIn, useViewportSegments } from "../layout/hinge.ts";
import { stackRows } from "../layout/portrait.ts";
import type { Divider, Rect } from "../layout/rects.ts";
import { usePortrait, useWidthTier } from "../layout/width-tier.ts";
import type { TerminalEnd, TerminalEndFacts } from "../terminal/terminal-end.ts";
import type { LayoutPane, LayoutTab } from "./layout-model.ts";
import { grantOf, handoverIn, paneAddress } from "@doriface/protocol/panels";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { handedTurns, keptClosed } from "../browser/handed-turns.ts";
import { useValue } from "../storage/value-store.ts";
import type { PaneGrant } from "../browser/use-agent-grant.ts";
import type { Session } from "./model.ts";
import type { PaneSends } from "./pane-sends.ts";
import { usePaneBox } from "./pane-box.ts";
import { PlacedPane } from "./pane-slot.tsx";
import { usePaneActions } from "./use-pane-actions.ts";
import { PaneDivider } from "./pane-divider.tsx";
import { linePosition } from "./line-position.ts";
import { snapTo, stopsOf } from "./pane-snap.ts";
import { arriveFrom } from "./tab-arrive-from.ts";
import { landsAfter } from "./terminal-drop.ts";
import { targetIn, usePaneDrag } from "./use-pane-drag.ts";
import { draggedTab, panelId } from "./tab-identifiers.ts";
import { useTabStripDrop, useTerminalDrag, useTerminalDropSurface } from "./terminal-drag.tsx";
import type { Layout, PaneTarget } from "./use-layout.ts";

/** Space between panes, px: the gap shows the canvas, so panes read as separate cards. */
export const PANE_GAP = 8;

export interface SplitPanesProps {
  readonly connection: HcConnection;
  readonly terminals: readonly Session[];
  readonly layout: Layout;
  /** Each tab's title as the strip shows it, so its panel is named the same (an unnamed tab takes its pane's title). */
  readonly titles: ReadonlyMap<string, string>;
  readonly onEnd: (address: string, end: TerminalEnd, started: boolean, facts?: TerminalEndFacts) => void;
  readonly onSplit: (axis: Axis, target: PaneTarget) => void;
  readonly onClose: (address: string) => void;
  readonly onEnded: (address: string, pid: number | null) => void;
  readonly sends: PaneSends;
  /** Docked under the focused pane of the tab in view only. */
  readonly dock: ReactNode;
}

/** The axis of the row or column a pane sits in: a fresh pane grows out of its neighbour along it. */
function axisAround(root: Node, pane: string): "row" | "column" | null {
  const path = pathTo(root, pane);
  const parent = path === null ? null : nodeAt(root, path.slice(0, -1));
  const type = parent?.["type"];
  return type === "row" || type === "column" ? type : null;
}

/**
 * Every tab's tree, each pane placed by its rectangle so a split or a close never remounts a terminal: panes are keyed
 * by id and only move. Hidden tabs stay mounted so their streams and scrollback survive tab switches.
 */
/** A drag of one divider in progress: the tab shows it before it is written. */
interface Preview {
  readonly tab: string;
  readonly container: string;
  readonly index: number;
  readonly delta: number;
  /** Set once let go: the tab's tree as it was, so the drag stays on screen until the write replaces that tree. */
  readonly over?: string;
}

/** The drag to show: a dropped one only until the tab's tree is no longer the one it was dropped on. */
function shownPreview(preview: Preview | null, tabs: readonly LayoutTab[]): Preview | null {
  if (preview?.over === undefined) return preview;
  const root = tabs.find((tab) => tab.key === preview.tab)?.root;
  return root !== undefined && JSON.stringify(root) === preview.over ? preview : null;
}

const HIDDEN: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** An agent's request to drive a browser pane, as its machine's `doriterm.ui` holds it (#3207). */
function grantIn(layout: Layout, tab: LayoutTab, pane: LayoutPane): PaneGrant | null {
  if (pane.mod !== BROWSER_MOD || tab.transient) return null;
  const ui = layout.layoutOf(tab.machine)?.ui;
  const grant = ui === undefined ? null : grantOf(ui, paneAddress("local", tab.id, pane.id));
  if (grant === null) return null;
  const { terminal, endpoint, ...asked } = grant;
  return { ...asked, driver: terminal, answeredBy: endpoint?.app ?? null };
}

/** An agent's hand-over of a browser pane to the person, as it stands in the pane's hold (#5510). */
function givenIn(layout: Layout, tab: LayoutTab, pane: LayoutPane): JsonObject | null {
  if (pane.mod !== BROWSER_MOD || tab.transient) return null;
  const ui = layout.layoutOf(tab.machine)?.ui;
  return ui === undefined || ui === null ? null : handoverIn(ui, paneAddress("local", tab.id, pane.id));
}

/**
 * The agent driving a pane, as its machine's `doriterm.ui` holds it (dt.panels.hold, a browser grant); null for none, and
 * for a browser pane that this app or another one keeps closed while the person has a page (#5510).
 */
function driverIn(layout: Layout, tab: LayoutTab, pane: LayoutPane, closed: boolean): string | null {
  if (tab.transient || (closed && pane.mod === BROWSER_MOD)) return null;
  const ui = layout.layoutOf(tab.machine)?.ui;
  const address = paneAddress("local", tab.id, pane.id);
  const holder = ui?.holds[address];
  if (ui === undefined || ui === null || holder?.kind !== "agent") return null;
  return grantOf(ui, address)?.waits === true ? null : holder.terminal;
}

export function SplitPanes(props: SplitPanesProps) {
  const { connection, terminals, layout, titles, sends, dock } = props;
  const actions = usePaneActions(props);
  const closed = keptClosed(useValue(handedTurns));
  // A medium screen in portrait stacks side-by-side panes; a two-pane split along a device's hinge puts its line there.
  const tier = useWidthTier();
  const portrait = usePortrait();
  const stacked = tier === "medium" && portrait;
  const segments = useViewportSegments();
  const [held, setPreview] = useState<Preview | null>(null);
  const preview = shownPreview(held, layout.tabs);
  if (held !== null && preview === null) setPreview(null);
  /** The tree a tab is laid out from: a divider drag in progress applied to it, and stacked in portrait. */
  const rootOf = (tab: LayoutTab): Node => {
    const dragged =
      preview?.tab === tab.key ? resizeAt(tab.root, preview.container, preview.index, preview.delta) : null;
    return stacked ? stackRows(dragged ?? tab.root) : (dragged ?? tab.root);
  };
  const [ref, box, page] = usePaneBox((size, at) =>
    layout.active === null
      ? null
      : arrangeOnHinge(rootOf(layout.active), size, PANE_GAP, layout.zoomed, hingeIn(segments, at)),
  );
  const hinge = hingeIn(segments, page);
  const byAddress = new Map(terminals.map((terminal) => [terminal.address, terminal]));
  // Each tab's panes as last laid out, in the box's coordinates: what a pane drag measures its drop zones against.
  const laidOut = useRef(new Map<string, ReadonlyMap<string, Rect>>());
  const stripDrop = useTabStripDrop();
  const { drag, grab } = usePaneDrag(
    ref,
    (tab) => laidOut.current.get(tab),
    (_tab, pane, target) => void layout.move(pane, target.pane, target.zone),
    stripDrop === null
      ? undefined
      : {
          over: stripDrop.inStrip,
          drop: (tab, pane) => {
            const rect = laidOut.current.get(tab)?.get(pane);
            const origin = ref.current?.getBoundingClientRect();
            void layout.detachPane?.(tab, pane).then((made) => {
              if (made !== null && rect !== undefined && origin !== undefined)
                arriveFrom(made, { x: origin.left + rect.x, y: origin.top + rect.y });
              return made;
            });
          },
        },
  );
  // Over the strip, a hollow tab opens where the pane will land as a tab of its own (landsAfter, as the write puts it).
  const slotAfter = drag?.onStrip === true ? landsAfter(layout.shown, drag.tab) : null;
  useEffect(() => {
    stripDrop?.setSlot(slotAfter === null ? null : { after: slotAfter, label: "Move to new tab" });
    return () => stripDrop?.setSlot(null);
  }, [slotAfter, stripDrop]);
  // A terminal dragged from the sidebar or tab strip drops on the tab in view, as a pane dragged by its header does.
  const fromList = useTerminalDrag();
  useTerminalDropSurface({
    targetAt: (address, x, y) => {
      const tab = layout.active;
      const whole = draggedTab(address);
      const takes =
        whole === null ? layout.takesTerminal(address, tab?.key ?? "") : layout.takesTab(whole, tab?.key ?? "");
      if (tab === null || layout.zoomed !== null || !takes) return null;
      const own = whole === null ? (tab.panes.find((pane) => pane.address === address)?.id ?? "") : "";
      const target = targetIn(ref.current, laidOut.current.get(tab.key), own, x, y);
      return target === null ? null : { tab: tab.key, ...target };
    },
    drop: (address, target) => void layout.dropTerminal(address, target),
  });
  /** A divider drag's delta, on the nearest stop of the tab as it was when the drag began. */
  const snapIn = (tab: LayoutTab, line: Divider, delta: number): number => {
    const rest = stacked ? stackRows(tab.root) : tab.root;
    const arrangement = arrangeOnHinge(rest, box, PANE_GAP, null, hinge);
    return snapTo(stopsOf(rest, arrangement, line, linePosition(rest, line.container, line.index)), delta);
  };
  // A divider drag lays panes out on every move; like a window resize it plays no motion, its release included: the
  // dropped drag stays on screen until its write lands, and that render changes the frame, so it moves no pane either.
  const frame = `${box.width}x${box.height}${preview === null ? "" : `:${preview.delta}`}`;
  return (
    <div className="min-h-0 flex-1 p-2">
      <div ref={ref} className="relative h-full w-full">
        {layout.tabs.map((tab) => {
          const selected = tab.key === layout.active?.key;
          const zoomed = selected ? layout.zoomed : null;
          const root = rootOf(tab);
          const { panes, dividers, containers } = arrangeOnHinge(root, box, PANE_GAP, zoomed, hinge);
          laidOut.current.set(tab.key, panes);
          // herdr-app drags panes only in a split tab that is not zoomed, and only where the layout takes edits.
          const movable =
            selected && zoomed === null && tab.panes.length > 1 && !tab.transient && tab.readOnly === null;
          const dropping =
            drag?.tab === tab.key ? drag.target : fromList?.target?.tab === tab.key ? fromList.target : null;
          const dropOn = dropping === null ? undefined : panes.get(dropping.pane);
          return (
            <div
              key={tab.mount ?? tab.key}
              id={panelId(tab.key)}
              role="tabpanel"
              aria-label={titles.get(tab.key) ?? (tab.name === "" ? "Tab" : tab.name)}
              hidden={!selected}
              // Its own stacking context: the terminals' scrollers are painted above the panes' other content
              // (styles.css, #3682), and never above the page's menus and popovers.
              className="absolute inset-0 isolate"
            >
              {tab.panes.map((pane) => {
                const placed = panes.get(pane.id);
                const grow = pane.id === layout.fresh ? axisAround(tab.root, pane.id) : null;
                const bump = layout.bumped?.pane === pane.id ? layout.bumped : null;
                // A pane a zoom hides stays mounted, so its stream and scrollback are there when it comes back.
                return (
                  <PlacedPane
                    key={pane.mount ?? pane.id}
                    {...(placed ?? HIDDEN)}
                    frame={frame}
                    grow={grow}
                    bump={bump}
                    hidden={placed === undefined}
                    shown={selected && placed !== undefined}
                    connection={connection}
                    machine={tab.machine}
                    tab={tab.key}
                    pane={pane.id}
                    mod={pane.mod}
                    props={pane.props}
                    terminal={pane.address === null ? undefined : byAddress.get(pane.address)}
                    split={tab.panes.length > 1}
                    focused={selected && layout.focused?.id === pane.id}
                    claimed={layout.claimed === pane.id}
                    zoomed={zoomed === pane.id}
                    actions={actions}
                    sends={sends}
                    dock={selected && layout.focused?.id === pane.id ? dock : null}
                    onGrab={movable ? grab(tab.key, pane.id) : undefined}
                    grant={grantIn(layout, tab, pane)}
                    given={givenIn(layout, tab, pane)}
                    driver={driverIn(layout, tab, pane, closed)}
                  />
                );
              })}
              {selected && !tab.transient && tab.readOnly === null
                ? dividers.map((divider) => (
                    <PaneDivider
                      key={`${divider.container}:${divider.index}`}
                      divider={divider}
                      container={containers.get(divider.container) ?? box}
                      position={linePosition(root, divider.container, divider.index)}
                      snap={(delta) => snapIn(tab, divider, delta)}
                      onPreview={(delta) =>
                        setPreview(
                          delta === null
                            ? null
                            : { tab: tab.key, container: divider.container, index: divider.index, delta },
                        )
                      }
                      onDrop={(delta) => {
                        const { container, index } = divider;
                        setPreview({ tab: tab.key, container, index, delta, over: JSON.stringify(tab.root) });
                        void layout.resize(container, index, delta).then((written) => {
                          if (!written) setPreview(null);
                          return written;
                        });
                      }}
                      onResize={(delta) => void layout.resize(divider.container, divider.index, delta)}
                      onEqualize={() => void layout.equalizeAt(divider.container, divider.index)}
                    />
                  ))
                : null}
              {drag?.tab === tab.key || (selected && fromList !== null) ? (
                <div aria-hidden data-pane-dragging className="absolute inset-0 z-10 cursor-grabbing" />
              ) : null}
              {dropping !== null && dropOn !== undefined ? (
                <div
                  aria-hidden
                  data-pane-drop={dropping.zone}
                  className="pointer-events-none absolute z-20 rounded-workspace border-2 border-ring bg-ring/15"
                  style={(({ x, y, width, height }) => ({ left: x, top: y, width, height }))(
                    dropPreview(dropOn, dropping.zone),
                  )}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
