import type { JsonObject } from "@doriface/protocol";
import { childrenOf, isContainer, panesOf, typeOf, weightOf, type Node } from "@doriface/protocol/layout";

/** A pane of a tab that shows no terminal (a file, a page, Devices): its id, its kind's mod and its props. */
export interface PanelLeaf {
  readonly kind: "panel";
  readonly pane: string;
  readonly mod: string;
  readonly props: JsonObject | null;
}

/**
 * A tab's panes as its layout lays them out, for a map drawn to the tab's real proportions (the phone's space screen):
 * a terminal's pane by the address its terminal is listed under, any other pane by its id and kind, or a split of
 * children along one axis, each with its share.
 */
export type TabShape =
  | { readonly kind: "pane"; readonly address: string }
  | PanelLeaf
  | {
      readonly kind: "split";
      readonly axis: "row" | "column";
      readonly parts: readonly { readonly share: number; readonly shape: TabShape }[];
    };

/**
 * The shape of a layout tree. A stack shows its first child; an empty block is left out, and a split left with one part
 * is that part. A child sized in pixels takes one share, as an unweighted child does. Null when the tree shows no pane.
 */
export function tabShape(root: Node, addressOf: (terminal: string) => string): TabShape | null {
  if (!isContainer(root)) {
    const pane = panesOf(root)[0];
    if (pane === undefined) return null;
    if (pane.terminal !== null) return { kind: "pane", address: addressOf(pane.terminal) };
    return pane.mod === null ? null : { kind: "panel", pane: pane.id, mod: pane.mod, props: pane.props };
  }
  const children = childrenOf(root);
  if (typeOf(root) === "stack") {
    const first = children[0];
    return first === undefined ? null : tabShape(first, addressOf);
  }
  const parts = children.flatMap((child) => {
    const shape = tabShape(child, addressOf);
    return shape === null ? [] : [{ share: weightOf(child) ?? 1, shape }];
  });
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0]?.shape ?? null;
  return { kind: "split", axis: typeOf(root) === "column" ? "column" : "row", parts };
}

/** The addresses of a shape's terminals, in layout order. */
export const shapePanes = (shape: TabShape): readonly string[] =>
  shape.kind === "pane"
    ? [shape.address]
    : shape.kind === "panel"
      ? []
      : shape.parts.flatMap((part) => shapePanes(part.shape));

/** The panes of a shape that show no terminal, in layout order. */
export const shapePanels = (shape: TabShape): readonly PanelLeaf[] =>
  shape.kind === "panel"
    ? [shape]
    : shape.kind === "pane"
      ? []
      : shape.parts.flatMap((part) => shapePanels(part.shape));

/**
 * The shape with only the terminals `keep` accepts, and every other pane, which has no program to end; a split left with
 * one part is that part, with none it is gone.
 */
export function keepPanes(shape: TabShape, keep: (address: string) => boolean): TabShape | null {
  if (shape.kind === "panel") return shape;
  if (shape.kind === "pane") return keep(shape.address) ? shape : null;
  const parts = shape.parts.flatMap((part) => {
    const kept = keepPanes(part.shape, keep);
    return kept === null ? [] : [{ share: part.share, shape: kept }];
  });
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0]?.shape ?? null;
  return { ...shape, parts };
}
