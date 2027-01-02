import { type Json, object, str } from "../props.ts";
import { countChars, plainValue } from "./runs.ts";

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
