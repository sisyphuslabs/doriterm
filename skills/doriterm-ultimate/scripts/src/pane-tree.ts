// Pane tree operations the Doriterm app's layout code (vendor/doriterm-layout) has no counterpart
// for: setting a pane's share of its line, and turning a row into a column or back.
import { isJsonObject } from "./vendor/doriterm-layout/json.ts";
import {
  childrenOf,
  typeOf,
  weightOf,
  withField,
  type Axis,
  type Node,
} from "./vendor/doriterm-layout/layout/node.ts";
import { MIN_SHARE, nodeAt, pathTo, replaceAt } from "./vendor/doriterm-layout/layout/tree.ts";

export type { Axis, Node } from "./vendor/doriterm-layout/layout/node.ts";

export const AXES: readonly Axis[] = ["row", "column"];

export const asNode = (value: unknown): Node | undefined =>
  isJsonObject(value) ? value : undefined;

export const blocksOf = (root: Node): readonly Node[] =>
  typeOf(root) === "block" ? [root] : childrenOf(root).flatMap(blocksOf);

export const terminalOf = (block: Node): string | undefined => {
  const content = block["content"];
  const terminal = isJsonObject(content) ? content["terminal"] : undefined;
  return typeof terminal === "string" ? terminal : undefined;
};

const isAxis = (node: Node | null): node is Node =>
  node !== null && (typeOf(node) === "row" || typeOf(node) === "column");

/** The nearest row or column above `pane` (of `axis` when given) and the index of the child on the way. */
const lineOf = (
  root: Node,
  pane: string,
  axis: Axis | undefined,
): { readonly path: readonly number[]; readonly index: number } | null => {
  const path = pathTo(root, pane);
  if (path === null) return null;
  for (let depth = path.length - 1; depth >= 0; depth -= 1) {
    const container = nodeAt(root, path.slice(0, depth));
    const index = path[depth];
    if (
      isAxis(container) &&
      index !== undefined &&
      (axis === undefined || typeOf(container) === axis)
    ) {
      return { path: path.slice(0, depth), index };
    }
  }
  return null;
};

const round = (weight: number): number => Math.round(weight * 1e6) / 1e6;

/**
 * The tree with pane `pane` (its place in the nearest row or column, of `axis` when given) taking
 * `share` of that line; the other children keep their proportions. `share` is held between
 * MIN_SHARE and 1 - MIN_SHARE. Null when the pane is alone in such a line or a child there is sized
 * in pixels.
 */
export const withShare = (root: Node, pane: string, share: number, axis?: Axis): Node | null => {
  const line = lineOf(root, pane, axis);
  const container = line === null ? null : nodeAt(root, line.path);
  if (line === null || container === null) return null;
  const children = childrenOf(container);
  const weights = children.map(weightOf);
  const own = weights[line.index];
  const child = children[line.index];
  if (children.length < 2 || own == null || child === undefined || weights.includes(null))
    return null;
  const others = weights.reduce<number>((sum, weight) => sum + (weight ?? 0), 0) - own;
  const held = Math.min(Math.max(share, MIN_SHARE), 1 - MIN_SHARE);
  const next = children.with(
    line.index,
    withField(child, "size", { weight: round((held * others) / (1 - held)) }),
  );
  return replaceAt(root, line.path, (node) => ({ ...node, children: next }));
};

/** A row or column the person sees: one with two or more children; a line of one shows nothing. */
const isSplit = (node: Node | null): node is Node => isAxis(node) && childrenOf(node).length > 1;

/** The tab's top split: the root, or the first split under it through lines of one child. */
const topSplit = (root: Node): readonly number[] | null => {
  let path: readonly number[] = [];
  for (let node = nodeAt(root, path); isAxis(node); node = nodeAt(root, path)) {
    if (isSplit(node)) return path;
    if (childrenOf(node).length !== 1) return null;
    path = [...path, 0];
  }
  return null;
};

/** The nearest split above `pane`. */
const splitAbove = (root: Node, pane: string): readonly number[] | null => {
  const path = pathTo(root, pane);
  if (path === null) return null;
  for (let depth = path.length - 1; depth >= 0; depth -= 1) {
    if (isSplit(nodeAt(root, path.slice(0, depth)))) return path.slice(0, depth);
  }
  return null;
};

/**
 * The tree with the split right above `pane` (the tab's top split when none is named) laid out
 * along `axis`. Null when there is no such split: a tab of one pane has no row or column to turn.
 */
export const withAxis = (root: Node, axis: Axis, pane?: string): Node | null => {
  const path = pane === undefined ? topSplit(root) : splitAbove(root, pane);
  const split = path === null ? null : nodeAt(root, path);
  if (path === null || split === null) return null;
  if (typeOf(split) === axis) return root;
  return replaceAt(root, path, (node) => withField(node, "type", axis));
};
