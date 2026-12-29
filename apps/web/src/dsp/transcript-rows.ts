import type { DspNode } from "./document.ts";
import { turnRows, type TurnRow } from "./kinds.tsx";
import { str } from "./props.ts";

/** How many rows one group holds. A group is laid out as one, and the browser's work a frame grows with their number. */
export const GROUP_SIZE = 24;
/** The space between rows, as `gap-5` sets it inside a turn. It belongs to the row above. */
const GAP_PX = 20;
const LINE_PX = 22.75;
const LETTER_PX = 8.4;
/** The column's own width at most. */
export const COLUMN_PX = 880;
const PAD_X = 32;

export interface RowGroup {
  readonly key: string;
  readonly rows: readonly TurnRow[];
}

const known = new WeakMap<DspNode, readonly TurnRow[]>();

/** A session's transcript as flat rows: a long turn is many of them, so it is never drawn whole. */
export const transcriptRows = (nodes: readonly DspNode[]): readonly TurnRow[] =>
  nodes.flatMap((node) => {
    const before = known.get(node);
    if (before !== undefined) return before;
    // A turn with an action of its own stays one row: the action covers all of it.
    const rows: readonly TurnRow[] =
      node.k === "turn" && node.p["actions"] === undefined
        ? turnRows(node)
        : [{ key: node.id, section: { kind: "message", node }, finished: false }];
    known.set(node, rows);
    return rows;
  });

/**
 * The rows in groups. One stays in the group it was first put in, so a row that is added or removed mounts no other anew,
 * and a group whose rows are the same is the same object.
 */
export function rowGroups(rows: readonly TurnRow[], before: readonly RowGroup[]): readonly RowGroup[] {
  const home = new Map(before.flatMap((group) => group.rows.map((row) => [row.key, group.key] as const)));
  const old = new Map(before.map((group) => [group.key, group]));
  const made = new Map<string, TurnRow[]>();
  let current: { readonly key: string; readonly rows: TurnRow[] } | undefined;
  for (const row of rows) {
    const own = home.get(row.key);
    const stays = own !== undefined && (own === current?.key || !made.has(own));
    if (current === undefined || (stays ? own !== current.key : current.rows.length >= GROUP_SIZE)) {
      let key = stays ? own : row.key;
      while (made.has(key)) key += "+";
      current = { key, rows: [] };
      made.set(key, current.rows);
    }
    current.rows.push(row);
  }
  return [...made].map(([key, held]) => {
    const was = old.get(key);
    const same = was?.rows.length === held.length && held.every((row, at) => row === was.rows[at]);
    return same && was !== undefined ? was : { key, rows: held };
  });
}

const linesOf = (node: DspNode, letters: number): number => {
  const text = str(node.p["text"]);
  return text === undefined
    ? node.c.reduce((sum, child) => sum + linesOf(child, letters), 0)
    : text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / letters)), 0);
};

/** A row's height with the space below it, guessed from its text until it is first drawn. A folded run is one line. */
export function guessedHeight({ section, finished }: TurnRow, width: number): number {
  if (section.kind === "aside") return (finished ? 28 : 28 * (section.nodes.length + 1)) + GAP_PX;
  const letters = Math.max(1, Math.floor((Math.min(width, COLUMN_PX) - PAD_X) / LETTER_PX));
  return Math.max(1, linesOf(section.node, letters)) * LINE_PX + GAP_PX;
}
