import { type Json, str, isDisabled } from "../props.ts";

export const rowDisabled = (row: Json): boolean => isDisabled(row);

export function enabledRowIds(rows: readonly Json[]): string[] {
  return rows.flatMap((row, at) => (rowDisabled(row) ? [] : [str(row["id"]) ?? String(at)]));
}

export function pickAfterClick(
  rows: readonly Json[],
  picked: readonly string[],
  anchor: string | null,
  row: string,
  shift: boolean,
): string[] {
  const range = shift && anchor !== null ? rowRangeIds(rows, anchor, row) : [];
  if (range.length > 0) {
    const pickedSet = new Set(picked);
    return [...picked, ...range.filter((id) => !pickedSet.has(id))];
  }
  return picked.includes(row) ? picked.filter((id) => id !== row) : [...picked, row];
}

export function rowRangeIds(rows: readonly Json[], from: string, to: string): string[] {
  const ids = rows.map((row, at) => str(row["id"]) ?? String(at));
  const start = ids.indexOf(from);
  const end = ids.indexOf(to);
  if (start < 0 || end < 0) return [];
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  const out: string[] = [];
  for (let at = low; at <= high; at += 1) {
    const row = rows[at];
    const id = ids[at];
    if (row !== undefined && id !== undefined && !rowDisabled(row)) out.push(id);
  }
  return out;
}
