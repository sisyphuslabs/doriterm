// Where a new panel block goes in a window: split beside a pane, or a tab of its own in a space.
// Shared by every call that opens a panel (dt.viewer.open, dt.git.show).
import type { Plan, Snapshot } from "./commit.ts";
import { DoritermError } from "./errors.ts";
import type { Raw } from "./json.ts";
import type { Op } from "./ops.ts";
import type { Node } from "./pane-tree.ts";
import { edgeOf, findPane, mayChange, type Side } from "./panes.ts";
import { LOCAL } from "./rpc.ts";
import { newSpace, spaceOf } from "./space-lookup.ts";
import { paneOf } from "./viewer-model.ts";
import { freshId, idOf } from "./vendor/doriterm-layout/layout/node.ts";
import { placeBeside } from "./vendor/doriterm-layout/layout/tree.ts";

export type PanelPlace = {
  /** A pane (address, id or the terminal it shows) to split; without it the panel gets its own tab. */
  readonly beside?: string;
  readonly side?: Side;
  /** The space a new tab goes to, its id or name (default: the first space). */
  readonly space?: string;
  /** The person's words, needed to split a tab that shows their own terminal. */
  readonly asked?: string;
};

/** PanelPlace's keys, for the option check of every call that takes one. */
export const PLACE = ["beside", "side", "space", "asked"];

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);

/** Whose window a call opens in: `on`, else the machine in the address of `beside`, else this one. */
export const windowOf = (given: { readonly on?: string; readonly beside?: string }): string => {
  if (given.beside === undefined) return given.on ?? LOCAL;
  const { machine } = paneOf(given.beside, given.on ?? LOCAL);
  if (given.on !== undefined && given.on !== machine)
    throw usage(
      `${given.beside} is not in ${given.on}'s window`,
      "leave `on` out: the address names the machine",
    );
  return machine;
};

const newTab = (snap: Snapshot, spaceName: string | undefined, tab: Raw): readonly Op[] => {
  const space = spaceName === undefined ? snap.spaces[0] : spaceOf(snap, spaceName);
  if (space !== undefined) return [{ kind: "tab.add", space: space.id, tab }];
  if (spaceName !== undefined && snap.spaces.length > 0) {
    throw usage(`no space is named '${spaceName}'`, "dt.workspace.spaces() lists the spaces");
  }
  const home = newSpace(snap, spaceName ?? "Home");
  return [
    { kind: "space.add", space: home },
    { kind: "tab.add", space: String(home["id"]), tab },
  ];
};

/** The plan that adds `block` to `machine`'s window, and the new pane's address. */
export const placePanel = (
  snap: Snapshot,
  machine: string,
  block: Node,
  name: string,
  given: PanelPlace,
): { readonly plan: Plan; readonly pane: string } => {
  const id = idOf(block);
  if (given.beside === undefined) {
    const tabId = freshId("tb");
    const tab: Raw = {
      id: tabId,
      name,
      root: { id: freshId("s"), type: "row", children: [block] },
    };
    return {
      plan: { ops: newTab(snap, given.space, tab), notes: [] },
      pane: `${machine}/${tabId}/${id}`,
    };
  }
  const target = findPane(snap, paneOf(given.beside, machine).pane);
  mayChange(snap, target.tab, given.asked, "split");
  const next = placeBeside(
    target.root,
    idOf(target.block),
    edgeOf(given.side),
    block,
    freshId("s"),
  );
  if (next === null)
    throw usage(`cannot split ${given.beside}`, "dt.workspace.spaces() shows each tab's panes");
  return {
    plan: {
      ops: [{ kind: "tab.root", tab: target.tab.id, from: target.root, to: next }],
      notes: [],
    },
    pane: `${machine}/${target.tab.id}/${id}`,
  };
};
