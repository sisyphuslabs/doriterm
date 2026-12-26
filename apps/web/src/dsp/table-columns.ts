import { type Json, object, str } from "./props.ts";
import { isDisabled } from "./props.ts";

export type Truncate = "end" | "start" | "middle";

export interface SpanRun {
  readonly t: string;
  readonly s?: string | undefined;
}

export const CHAR_PX = 8;
export const CELL_PAD_PX = 28;
export const GROW_FLOOR_CHARS = 24;

const countChars = (text: string): number => Array.from(text).length;

export const truncateOf = (value: unknown): Truncate =>
  value === "start" ? "start" : value === "middle" ? "middle" : "end";

export const columnPriority = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

export const columnGrow = (value: unknown): number => {
  const grow = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return grow > 0 ? grow : 0;
};

export const naturalWidth = (chars: number): number => chars * CHAR_PX + CELL_PAD_PX;

export const columnMaxChars = (widthPx: number): number =>
  Math.max(0, Math.floor((widthPx - CELL_PAD_PX) / CHAR_PX + 0.01));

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

export function spanRuns(value: unknown): readonly SpanRun[] {
  if (typeof value === "string") return [{ t: value }];
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return [{ t: item }];
    const record = object(item);
    const t = str(record?.["t"]);
    if (t === undefined) return [];
    const s = str(record?.["s"]);
    return [s === undefined ? { t } : { t, s }];
  });
}

const plainValue = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return spanRuns(value)
      .map((run) => run.t)
      .join("");
  return "";
};

const recordList = (value: unknown): readonly Json[] =>
  Array.isArray(value)
    ? value.flatMap((item) => {
        const record = object(item);
        return record === undefined ? [] : [record];
      })
    : [];

function textWidthOf(value: unknown): number {
  if (typeof value === "string") return countChars(value);
  if (Array.isArray(value)) return countChars(plainValue(value));
  return 0;
}

export function cellCharacterWidth(value: unknown): number {
  const cell = object(value);
  if (cell === undefined) {
    if (typeof value === "string" || Array.isArray(value)) return textWidthOf(value);
    if (typeof value === "number" || typeof value === "boolean") return String(value).length;
    return 0;
  }
  const shape = (key: string): Json | undefined => object(cell[key]);
  if (shape("meter") !== undefined || shape("spark") !== undefined) return 8;
  const badge = shape("badge");
  if (badge !== undefined) return textWidthOf(badge["text"]) + 2;
  const button = shape("button");
  if (button !== undefined) {
    const icon = button["icon"] === undefined ? 0 : 3;
    const keys = Array.isArray(button["keys"]) ? button["keys"].length : 0;
    return textWidthOf(button["text"]) + 3 + icon + keys * 3;
  }
  if (cell["text"] !== undefined) {
    const mark = cell["dot"] !== undefined || cell["icon"] !== undefined ? 3 : 0;
    return textWidthOf(cell["text"]) + mark;
  }
  for (const nested of Object.values(cell)) {
    const inner = object(nested);
    if (inner?.["text"] !== undefined) return textWidthOf(inner["text"]);
  }
  return 0;
}

export function cellText(value: unknown): string {
  const cell = object(value);
  if (cell === undefined) {
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return plainValue(value);
  }
  const meter = object(cell["meter"]);
  if (meter !== undefined) {
    const title = str(meter["title"]);
    if (title !== undefined && title !== "") return title;
    let tip = "";
    let total = 0;
    const parts = recordList(meter["parts"]);
    for (const part of parts) {
      const raw = typeof part["value"] === "number" ? part["value"] : 0;
      const amount = Math.min(Math.max(raw, 0), Math.max(0, 1 - total));
      total += amount;
      const label = str(part["label"]);
      if (label !== undefined && label !== "") {
        if (tip !== "") tip += " · ";
        tip += `${label} ${Math.round(amount * 100)}%`;
      }
    }
    if (tip === "") {
      const raw = typeof meter["value"] === "number" ? meter["value"] : parts.length > 0 ? total : undefined;
      if (raw !== undefined) return `${Math.round(Math.min(Math.max(raw, 0), 1) * 100)}%`;
    }
    return tip;
  }
  for (const key of ["badge", "button"]) {
    const nested = object(cell[key]);
    if (nested !== undefined) return str(nested["text"]) ?? "";
  }
  if (object(cell["spark"]) !== undefined) return "";
  if (cell["text"] !== undefined) return plainValue(cell["text"]);
  const entries = Object.entries(cell);
  if (entries.length === 1) {
    const inner = object(entries[0]?.[1]);
    if (inner?.["text"] !== undefined) return plainValue(inner["text"]);
  }
  return "";
}

export function rowCopyText(cols: readonly Json[], row: Json): string {
  const cells = object(row["cells"]) ?? {};
  return cols
    .flatMap((col) => {
      const id = str(col["id"]);
      return id === undefined ? [] : [id];
    })
    .map((id) => cellText(cells[id]))
    .join("\t");
}

export function neededWidth(natural: number, grow: number, floor: number): number {
  return grow > 0 ? Math.min(natural, floor) : natural;
}

export function visibleColumns(widths: readonly number[], priorities: readonly number[], available: number): boolean[] {
  const shown = widths.map(() => true);
  let total = widths.reduce((sum, width) => sum + width, 0);
  const order = widths
    .map((_, index) => index)
    .toSorted((a, b) => {
      const pa = priorities[a] ?? 0;
      const pb = priorities[b] ?? 0;
      const compare = pa < pb ? -1 : pa > pb ? 1 : 0;
      return compare === 0 ? b - a : compare;
    });
  let left = widths.length;
  for (const index of order) {
    if (total <= available + 0.01 || left <= 1) break;
    shown[index] = false;
    total -= widths[index] ?? 0;
    left -= 1;
  }
  return shown;
}

export function trackWidths(
  natural: readonly number[],
  grow: readonly number[],
  available: number,
  floor: number,
): number[] {
  const sum = natural.reduce((total, width) => total + width, 0);
  const spare = available - sum;
  const weight = grow.reduce((total, share) => total + share, 0);
  if (spare < 0 && sum > 0) {
    const room = natural.map((width, index) => ((grow[index] ?? 0) > 0 ? Math.max(width - floor, 0) : 0));
    const elastic = room.reduce((total, width) => total + width, 0);
    const taken = Math.min(-spare, elastic);
    const widths = natural.map((width, index) =>
      elastic > 0 ? width - (taken * (room[index] ?? 0)) / elastic : width,
    );
    const rest = -spare - taken;
    const left = widths.reduce((total, width) => total + width, 0);
    return widths.map((width) => (rest > 0 && left > 0 ? Math.max(width - (rest * width) / left, 0) : width));
  }
  return natural.map((width, index) =>
    spare > 0 && weight > 0 ? width + (spare * (grow[index] ?? 0)) / weight : width,
  );
}

const styleHasPath = (style: string | undefined): boolean => style !== undefined && style.split(/\s+/).includes("path");

const looksLikePath = (text: string): boolean => text.includes("/") && !/\s/.test(text);

function shortenPath(path: string, excess: number): string | undefined {
  const parts = path.split("/").filter((part) => part !== "");
  if (parts.length < 2) return undefined;
  const length = countChars(path);
  for (let drop = 1; drop < parts.length; drop += 1) {
    const short = `…/${parts.slice(drop).join("/")}`;
    if (length - countChars(short) >= excess) return short;
  }
  return undefined;
}

function cutRuns(runs: readonly SpanRun[], max: number, mode: Truncate): SpanRun[] {
  const total = runs.reduce((sum, run) => sum + countChars(run.t), 0);
  const keep = Math.max(0, max - 1);
  const head = mode === "end" ? keep : mode === "start" ? 0 : Math.ceil(keep / 2);
  const tail = mode === "end" ? 0 : mode === "start" ? keep : Math.floor(keep / 2);
  const from = total - tail;
  const out: SpanRun[] = [];
  let at = 0;
  let placed = false;
  for (const run of runs) {
    let text = "";
    for (const ch of Array.from(run.t)) {
      const inHead = at < head;
      if (!inHead && !placed) {
        placed = true;
        text += "…";
      }
      if (inHead || at >= from) text += ch;
      at += 1;
    }
    if (text !== "") out.push(run.s === undefined ? { t: text } : { t: text, s: run.s });
  }
  return out;
}

export function truncateRuns(runs: readonly SpanRun[], max: number, mode: Truncate): SpanRun[] {
  const copy = runs.map((run) => (run.s === undefined ? { t: run.t } : { t: run.t, s: run.s }));
  const total = copy.reduce((sum, run) => sum + countChars(run.t), 0);
  if (total <= max) return copy;
  if (max <= 0) return [];
  let work = copy;
  if (mode === "middle") {
    let pathAt = copy.findIndex((run) => styleHasPath(run.s));
    if (pathAt < 0 && copy.every((run) => (run.s ?? "") === "") && looksLikePath(plainValue(copy))) {
      pathAt = 0;
    }
    const run = pathAt < 0 ? undefined : copy[pathAt];
    if (run !== undefined) {
      const short = shortenPath(run.t, total - max);
      if (short !== undefined) {
        work = copy.map((item, index) => {
          if (index !== pathAt) return item;
          return item.s === undefined ? { t: short } : { t: short, s: item.s };
        });
        if (work.reduce((sum, item) => sum + countChars(item.t), 0) <= max) return work;
      }
    }
  }
  return cutRuns(work, max, mode);
}

export function truncateText(text: string, max: number, mode: Truncate): string {
  return truncateRuns([{ t: text }], max, mode)
    .map((run) => run.t)
    .join("");
}

export function truncateValue(value: unknown, max: number, mode: Truncate): unknown {
  if (mode === "end") return value;
  if (typeof value === "string") return truncateText(value, max, mode);
  if (Array.isArray(value)) return truncateRuns(spanRuns(value), max, mode);
  return value;
}
