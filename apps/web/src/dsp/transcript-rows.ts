import type { DspNode } from "./document.ts";
import { turnRows, type TurnRow } from "./kinds.tsx";

/** A session's transcript as the flat rows it is windowed by: a long turn is many rows, so it is never drawn whole. */
export const transcriptRows = (nodes: readonly DspNode[]): readonly TurnRow[] =>
  nodes.flatMap((node) =>
    // A turn with an action of its own stays one row: the action covers all of it.
    node.k === "turn" && node.p["actions"] === undefined
      ? turnRows(node)
      : [{ key: node.id, section: { kind: "message", node }, finished: false, tight: false }],
  );

/** The rows to draw, in order: those on screen, those the user acted in, and all of a text selection. */
export function drawnRows(
  onScreen: readonly number[],
  rows: readonly TurnRow[],
  touched: ReadonlySet<string>,
  selected: readonly [string, string] | null,
): number[] {
  const drawn = new Set(onScreen);
  const ends = selected?.map((key) => rows.findIndex((row) => row.key === key)) ?? [];
  const [from, to] = [Math.min(...ends), Math.max(...ends)];
  rows.forEach((row, index) => {
    if (touched.has(row.key) || (from >= 0 && index >= from && index <= to)) drawn.add(index);
  });
  return [...drawn].toSorted((a, b) => a - b);
}
