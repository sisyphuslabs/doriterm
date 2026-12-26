// Plans for pane changes inside tabs: move, swap, resize, equalize, turn (opening and closing a
// pane of any kind is pane-plan.ts). Each one is a `tab.root` op (the tab's tree before and
// after), so undo and redo replay it like any other change. The tree edits are the Doriterm
// app's own (vendor/doriterm-layout).
import { checkChoice } from "./dialect/refusals.ts";
import type { Plan, Snapshot } from "./commit.ts";
import type { SpaceView, TabView } from "./doc.ts";
import { DoritermError, fail } from "./errors.ts";
import { sameJson } from "./json.ts";
import type { Op } from "./ops.ts";
import {
  asNode,
  blocksOf,
  terminalOf,
  withAxis,
  withShare,
  type Axis,
  type Node,
} from "./pane-tree.ts";
import { locate, notOurs } from "./targets.ts";
import { freshId, idOf } from "./vendor/doriterm-layout/layout/node.ts";
import {
  equalize,
  movePane,
  placeBeside,
  removePane,
  replacePane,
  swapPanes,
  type Edge,
} from "./vendor/doriterm-layout/layout/tree.ts";

export type Side = "left" | "right" | "up" | "down";
const EDGE: Readonly<Record<Side, Edge>> = {
  left: "left",
  right: "right",
  up: "top",
  down: "bottom",
};

/** The edge of a pane that `side` names. */
export const edgeOf = (side: Side = "right"): Edge => {
  checkChoice(fail, "place", "side", side, Object.keys(EDGE));
  return EDGE[side];
};

type Pane = {
  readonly space: SpaceView;
  readonly tab: TabView;
  readonly root: Node;
  readonly block: Node;
  readonly whole: boolean;
};

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);
const LAYOUT = "dt.workspace.spaces() shows each tab's panes; pick a pane and side that exist";
const rootOf = (tab: TabView): Node =>
  asNode(tab.raw["root"]) ?? { children: [], id: tab.id, type: "row" };

/**
 * A pane by its id or the terminal it shows. A tab (id or name) stands for its only pane, or with
 * `wholeTab` for the whole tab, however many panes it has.
 */
export const findPane = (snap: Snapshot, target: string, wholeTab = false): Pane => {
  const hits = snap.spaces.flatMap((space) =>
    space.tabs.flatMap((tab) => {
      const root = rootOf(tab);
      return blocksOf(root)
        .filter((block) => idOf(block) === target || terminalOf(block) === target)
        .map((block) => ({ space, tab, root, block, whole: false }));
    }),
  );
  if (hits.length > 1) {
    throw new DoritermError(
      "ambiguous",
      `${hits.length} panes show '${target}'; use the pane id`,
      "dt.workspace.spaces() lists each tab's panes with their ids",
    );
  }
  const [hit] = hits;
  if (hit !== undefined) return hit;
  const { space, tab } = locate(snap, target);
  const root = rootOf(tab);
  const [only, ...more] = blocksOf(root);
  if (only === undefined || (more.length > 0 && !wholeTab)) {
    throw usage(
      `tab '${target}' has ${blocksOf(root).length} panes`,
      "name one by its terminal or pane id",
    );
  }
  return { space, tab, root, block: only, whole: true };
};

/** The person's tabs change only on their words; a tab showing a terminal hc lost never does. */
export const mayChange = (
  snap: Snapshot,
  tab: TabView,
  asked: string | undefined,
  action: string,
) => {
  const why = notOurs(snap, tab.terminals);
  if (why === undefined) return;
  const lost = tab.terminals.some((each) => !snap.terminals.has(each));
  if (asked !== undefined && !lost) return;
  throw new DoritermError(
    "protected",
    `tab '${tab.name || tab.id}': ${why}; refusing to ${action} it`,
    lost ? "leave it as it is" : "pass asked: the person's own words for this change",
  );
};

const replaced = (tab: TabView, from: Node, to: Node | null, why: string): readonly Op[] => {
  if (to === null) throw usage(why, LAYOUT);
  return sameJson(from, to) ? [] : [{ kind: "tab.root", tab: tab.id, from, to }];
};

/** The tab without the pane; a tab left with no pane goes, its other terminals keep running. */
export const without = (pane: Pane): readonly Op[] => {
  const left = removePane(pane.root, idOf(pane.block));
  if (left === null || blocksOf(left).length === 0) {
    return [{ kind: "tab.remove", space: pane.space.id, tab: pane.tab.raw }];
  }
  return replaced(pane.tab, pane.root, left, "the pane is not in its tab");
};

const plan = (ops: readonly Op[]): Plan => ({ ops, notes: [] });

export const planMovePane = (
  snap: Snapshot,
  source: string,
  target: string,
  given: { readonly side?: Side | undefined; readonly asked?: string | undefined },
): Plan => {
  const [from, to] = [findPane(snap, source), findPane(snap, target)];
  if (idOf(from.block) === idOf(to.block))
    throw usage("a pane cannot move beside itself", "name two different panes");
  mayChange(snap, from.tab, given.asked, "rearrange");
  mayChange(snap, to.tab, given.asked, "rearrange");
  const edge = edgeOf(given.side);
  if (from.tab.id === to.tab.id) {
    const next = movePane(from.root, idOf(from.block), idOf(to.block), edge, freshId("s"));
    return plan(replaced(from.tab, from.root, next, `cannot move ${source}`));
  }
  const placed = placeBeside(to.root, idOf(to.block), edge, from.block, freshId("s"));
  return plan([...without(from), ...replaced(to.tab, to.root, placed, `cannot move ${source}`)]);
};

export const planSwap = (snap: Snapshot, a: string, b: string, asked?: string): Plan => {
  const [one, two] = [findPane(snap, a), findPane(snap, b)];
  mayChange(snap, one.tab, asked, "rearrange");
  mayChange(snap, two.tab, asked, "rearrange");
  const [idA, idB] = [idOf(one.block), idOf(two.block)];
  if (one.tab.id === two.tab.id) {
    return plan(
      replaced(one.tab, one.root, swapPanes(one.root, idA, idB), `cannot swap ${a} and ${b}`),
    );
  }
  return plan([
    ...replaced(one.tab, one.root, replacePane(one.root, idA, two.block), `cannot swap ${a}`),
    ...replaced(two.tab, two.root, replacePane(two.root, idB, one.block), `cannot swap ${b}`),
  ]);
};

export const planResize = (
  snap: Snapshot,
  target: string,
  share: number,
  given: { readonly axis?: Axis | undefined; readonly asked?: string | undefined },
): Plan => {
  if (!(share > 0 && share < 1))
    throw usage(`share must be between 0 and 1, not ${share}`, "pass a fraction such as 0.5");
  const pane = findPane(snap, target);
  mayChange(snap, pane.tab, given.asked, "resize");
  const next = withShare(pane.root, idOf(pane.block), share, given.axis);
  return plan(
    replaced(
      pane.tab,
      pane.root,
      next,
      `${target} has no ${given.axis ?? "row or column"} to share`,
    ),
  );
};

export const planEqualize = (snap: Snapshot, target: string, asked?: string): Plan => {
  const pane = findPane(snap, target, true);
  mayChange(snap, pane.tab, asked, "resize");
  return plan(replaced(pane.tab, pane.root, equalize(pane.root), "nothing to equalize"));
};

export const planTurn = (snap: Snapshot, target: string, axis: Axis, asked?: string): Plan => {
  const pane = findPane(snap, target, true);
  mayChange(snap, pane.tab, asked, "rearrange");
  const next = withAxis(pane.root, axis, pane.whole ? undefined : idOf(pane.block));
  if (next === null) {
    throw usage(
      `${target} is in no row or column of two or more panes`,
      "split it first; a pane alone has no row or column to turn",
    );
  }
  return plan(replaced(pane.tab, pane.root, next, `cannot turn ${target}`));
};
