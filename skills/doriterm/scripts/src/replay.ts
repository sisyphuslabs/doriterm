import type { Plan, Snapshot } from "./commit.ts";
import { idOf, terminalsIn } from "./doc.ts";
import { assertNever } from "./errors.ts";
import { rawOf, sameJson, text } from "./json.ts";
import type { Op } from "./ops.ts";
import { BROWSER_MOD, TARGET, VIEWER_MODS } from "./pane-kinds.ts";
import { asNode } from "./pane-tree.ts";
import { notOurs } from "./targets.ts";
import type { JsonValue } from "./vendor/doriterm-layout/json.ts";
import { childrenOf, typeOf, type Node } from "./vendor/doriterm-layout/layout/node.ts";

const changesPanes = (op: Op): boolean =>
  op.kind === "tab.root" || op.kind === "tab.add" || op.kind === "tab.remove";

const tabOf = (op: Op): string =>
  op.kind === "tab.root"
    ? op.tab
    : op.kind === "tab.add" || op.kind === "tab.remove"
      ? idOf(op.tab)
      : "";
const treeBefore = (op: Op): readonly string[] =>
  op.kind === "tab.root"
    ? terminalsIn(op.from)
    : op.kind === "tab.remove"
      ? terminalsIn(op.tab["root"])
      : [];
const treeAfter = (op: Op): readonly string[] =>
  op.kind === "tab.root"
    ? terminalsIn(op.to)
    : op.kind === "tab.add"
      ? terminalsIn(op.tab["root"])
      : [];

/**
 * The parts of a change that are replayed whole or not at all. The ops that change pane trees are
 * one part: a pane moved or swapped between two tabs wrote both, and half of that shows it twice
 * or nowhere.
 */
export const stepsOf = (ops: readonly Op[]): readonly (readonly Op[])[] => {
  const panes = ops.filter(changesPanes);
  return ops.flatMap((op) => {
    if (!changesPanes(op)) return [[op]];
    return op === panes[0] ? [panes] : [];
  });
};

const VIEWS: ReadonlySet<string | undefined> = new Set([
  ...Object.values(VIEWER_MODS),
  BROWSER_MOD,
]);

/** The tree without what its viewers and web pages keep of their view (wrap, zoom, line, find). */
const withoutViews = (node: Node): JsonValue => {
  if (typeOf(node) !== "block")
    return { ...node, children: childrenOf(node).map((child) => withoutViews(child)) };
  const content = rawOf(node["content"]);
  const mod = text(content, "mod");
  if (!VIEWS.has(mod)) return node;
  const props = rawOf(content["props"]);
  return {
    ...node,
    content: { mod: mod ?? null, shows: TARGET.map((key) => text(props, key) ?? null) },
  };
};

/** Whether a step changed only the view of panes, which needs no words in any tab. */
const onlyViews = (op: Op): boolean => {
  if (op.kind !== "tab.root") return false;
  const [from, to] = [asNode(op.from), asNode(op.to)];
  return from !== undefined && to !== undefined && sameJson(withoutViews(from), withoutViews(to));
};

/**
 * The steps that may be replayed now. Steps on the person's tabs are left out, except one that only
 * changes a pane's view, and those of a change they asked for (`asked`), whose terminals hc must
 * still know.
 */
export const replayable = (snap: Snapshot, ops: readonly Op[], asked = false): Plan => {
  const shown = new Map(
    snap.spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, tab.terminals])),
  );
  const inSpace = (id: string): readonly string[] =>
    snap.spaces
      .filter((space) => space.id === id)
      .flatMap((space) => space.tabs.flatMap((tab) => tab.terminals));
  const terminalsOf = (op: Op): readonly string[] => {
    switch (op.kind) {
      case "tab.move":
      case "tab.rename":
        return shown.get(op.tab) ?? [];
      case "tab.add":
      case "tab.remove":
        return shown.get(idOf(op.tab)) ?? terminalsIn(op.tab["root"]);
      case "tab.root":
        return [...new Set([...(shown.get(op.tab) ?? []), ...terminalsIn(op.to)])];
      case "space.rename":
        return inSpace(op.space);
      case "space.add":
      case "space.remove":
      case "space.move":
        return [];
      default:
        return assertNever(op);
    }
  };
  const judge = (op: Op): string | undefined => {
    if (onlyViews(op)) return undefined;
    const terminals = terminalsOf(op);
    const lifted = asked && terminals.every((each) => snap.terminals.has(each));
    return lifted ? undefined : notOurs(snap, terminals);
  };
  /** A terminal the step brings back that has a pane in another tab by now. */
  const shownTwice = (step: readonly Op[]): string | undefined => {
    const panes = step.filter(changesPanes);
    const own = new Set(panes.map(tabOf));
    const had = new Set(panes.flatMap(treeBefore));
    const back = panes.flatMap(treeAfter).filter((each) => !had.has(each));
    for (const [tab, terminals] of shown) {
      const twice = own.has(tab) ? undefined : back.find((each) => terminals.includes(each));
      if (twice !== undefined) return `${twice} is shown in another tab now`;
    }
    return undefined;
  };
  const judged = stepsOf(ops).map((step) => ({
    step,
    why: step.map(judge).find((each) => each !== undefined) ?? shownTwice(step),
  }));
  return {
    ops: judged.flatMap(({ step, why }) => (why === undefined ? step : [])),
    notes: judged.flatMap(({ step, why }) =>
      why === undefined ? [] : [`left ${step.map((op) => op.kind).join(" and ")} alone: ${why}`],
    ),
  };
};
