import { childrenOf, isContainer, panesOf, typeOf, weightOf, type Node } from "@doriface/protocol/layout";

/**
 * A tab's panes as its layout lays them out, for a map drawn to the tab's real proportions (the phone's space screen):
 * a pane by the address its terminal is listed under, or a split of children along one axis, each with its share.
 */
export type TabShape =
  | { readonly kind: "pane"; readonly address: string }
  | {
      readonly kind: "split";
      readonly axis: "row" | "column";
      readonly parts: readonly { readonly share: number; readonly shape: TabShape }[];
    };

/**
 * The shape of a layout tree. A stack shows its first child; a herdr-app panel or an empty block is left out, and a split
 * left with one part is that part. A child sized in pixels takes one share, as an unweighted child does. Null when the
 * tree shows no terminal.
 */
export function tabShape(root: Node, addressOf: (terminal: string) => string): TabShape | null {
  if (!isContainer(root)) {
    const terminal = panesOf(root)[0]?.terminal ?? null;
    return terminal === null ? null : { kind: "pane", address: addressOf(terminal) };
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

/** The addresses of a shape's panes, in layout order. */
export const shapePanes = (shape: TabShape): readonly string[] =>
  shape.kind === "pane" ? [shape.address] : shape.parts.flatMap((part) => shapePanes(part.shape));

/** The shape with only the panes `keep` accepts; a split left with one part is that part, with none it is gone. */
export function keepPanes(shape: TabShape, keep: (address: string) => boolean): TabShape | null {
  if (shape.kind === "pane") return keep(shape.address) ? shape : null;
  const parts = shape.parts.flatMap((part) => {
    const kept = keepPanes(part.shape, keep);
    return kept === null ? [] : [{ share: part.share, shape: kept }];
  });
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0]?.shape ?? null;
  return { ...shape, parts };
}
