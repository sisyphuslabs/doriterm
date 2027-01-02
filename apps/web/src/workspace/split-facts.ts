import type { JsonObject } from "@doriface/protocol";
import { type Node, nodeAt, pathTo } from "@doriface/protocol/layout";
import type { Rect } from "../layout/rects.ts";
import type { LayoutPane, LayoutTab } from "../layout/layout-model.ts";
import { grantOf, handoverIn, paneAddress } from "@doriface/protocol/panels";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import type { PaneGrant } from "../browser/use-agent-grant.ts";
import type { Layout } from "./tab-layout.ts";

/** The axis of the row or column a pane sits in: a fresh pane grows out of its neighbour along it. */
export function axisAround(root: Node, pane: string): "row" | "column" | null {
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
export interface Preview {
  readonly tab: string;
  readonly container: string;
  readonly index: number;
  readonly delta: number;
  /** Set once let go: the tab's tree as it was, so the drag stays on screen until the write replaces that tree. */
  readonly over?: string;
}

/** The drag to show: a dropped one only until the tab's tree is no longer the one it was dropped on. */
export function shownPreview(preview: Preview | null, tabs: readonly LayoutTab[]): Preview | null {
  if (preview?.over === undefined) return preview;
  const root = tabs.find((tab) => tab.key === preview.tab)?.root;
  return root !== undefined && JSON.stringify(root) === preview.over ? preview : null;
}

export const HIDDEN: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** An agent's request to drive a browser pane, as its machine's `doriterm.ui` holds it (#3207). */
export function grantIn(layout: Layout, tab: LayoutTab, pane: LayoutPane): PaneGrant | null {
  if (pane.mod !== BROWSER_MOD || tab.transient) return null;
  const ui = layout.layoutOf(tab.machine)?.ui;
  const grant = ui === undefined ? null : grantOf(ui, paneAddress("local", tab.id, pane.id));
  if (grant === null) return null;
  const { terminal, endpoint, ...asked } = grant;
  return { ...asked, driver: terminal, answeredBy: endpoint?.app ?? null };
}

/** An agent's hand-over of a browser pane to the person, as it stands in the pane's hold (#5510). */
export function givenIn(layout: Layout, tab: LayoutTab, pane: LayoutPane): JsonObject | null {
  if (pane.mod !== BROWSER_MOD || tab.transient) return null;
  const ui = layout.layoutOf(tab.machine)?.ui;
  return ui === undefined || ui === null ? null : handoverIn(ui, paneAddress("local", tab.id, pane.id));
}

/**
 * The agent driving a pane, as its machine's `doriterm.ui` holds it (dt.panels.hold, a browser grant); null for none, and
 * for a browser pane that this app or another one keeps closed while the person has a page (#5510).
 */
export function driverIn(layout: Layout, tab: LayoutTab, pane: LayoutPane, closed: boolean): string | null {
  if (tab.transient || (closed && pane.mod === BROWSER_MOD)) return null;
  const ui = layout.layoutOf(tab.machine)?.ui;
  const address = paneAddress("local", tab.id, pane.id);
  const holder = ui?.holds[address];
  if (ui === undefined || ui === null || holder?.kind !== "agent") return null;
  return grantOf(ui, address)?.waits === true ? null : holder.terminal;
}
