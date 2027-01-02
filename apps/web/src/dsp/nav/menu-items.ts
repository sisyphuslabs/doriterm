import { type Json, object, str } from "../props.ts";

const labelFromId = (id: string): string => {
  const words = id.replace(/[-_]+/g, " ").trim();
  return words === "" ? id : words.charAt(0).toUpperCase() + words.slice(1);
};

const KEY_GLYPHS: Readonly<Record<string, string>> = {
  cmd: "⌘",
  command: "⌘",
  meta: "⌘",
  shift: "⇧",
  alt: "⌥",
  opt: "⌥",
  option: "⌥",
  ctrl: "⌃",
  control: "⌃",
  enter: "↵",
  return: "↵",
  backspace: "⌫",
  delete: "⌦",
  del: "⌦",
  esc: "⎋",
  escape: "⎋",
  tab: "⇥",
  space: "␣",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
};

const keyGlyph = (key: string): string => KEY_GLYPHS[key.toLowerCase()] ?? key;

export function keysText(keys: unknown): string | undefined {
  if (typeof keys === "string") return keys === "" ? undefined : keyGlyph(keys);
  if (!Array.isArray(keys)) return undefined;
  const parts = keys.map((key) => keyGlyph(String(key))).filter((part) => part !== "");
  return parts.length === 0 ? undefined : parts.join("");
}

export interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon: string | undefined;
  readonly keys: string | undefined;
  readonly detail: string | undefined;
  readonly checked: boolean | undefined;
  readonly radio: string | undefined;
  readonly disabled: boolean | string;
  readonly danger: boolean;
  readonly items: readonly MenuEntry[] | undefined;
}

export type MenuEntry =
  | { readonly kind: "separator" }
  | { readonly kind: "header"; readonly label: string }
  | { readonly kind: "item"; readonly item: MenuItem };

function menuItem(record: Json, id: string, items: readonly MenuEntry[] | undefined): MenuItem {
  const checked = typeof record["checked"] === "boolean" ? record["checked"] : undefined;
  const radioRaw = str(record["radio"]);
  const radio = radioRaw === "" ? undefined : radioRaw;
  const disabledRaw = record["disabled"];
  const disabled = disabledRaw === true ? true : typeof disabledRaw === "string" ? disabledRaw : false;
  return {
    id,
    label: str(record["label"]) ?? labelFromId(id),
    icon: str(record["icon"]),
    keys: keysText(record["keys"]),
    detail: str(record["detail"]),
    checked,
    radio,
    disabled,
    danger: record["danger"] === true,
    items,
  };
}

export function parseMenuEntries(value: unknown): readonly MenuEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: MenuEntry[] = [];
  for (const raw of value) {
    if (raw === "-") {
      entries.push({ kind: "separator" });
      continue;
    }
    if (typeof raw === "string") {
      if (raw !== "") entries.push({ kind: "item", item: menuItem({}, raw, undefined) });
      continue;
    }
    const record = object(raw);
    if (record === undefined || record["hidden"] === true) continue;
    const header = str(record["header"]);
    if (header !== undefined) {
      entries.push({ kind: "header", label: header });
      continue;
    }
    const id = str(record["id"]);
    if (id === undefined || id === "") continue;
    const sub = parseMenuEntries(record["items"]);
    entries.push({ kind: "item", item: menuItem(record, id, sub.length > 0 ? sub : undefined) });
  }
  return entries;
}

export function plainMenuItem(id: string, label: string, icon: string | undefined): MenuItem {
  return {
    id,
    label,
    icon,
    keys: undefined,
    detail: undefined,
    checked: undefined,
    radio: undefined,
    disabled: false,
    danger: false,
    items: undefined,
  };
}

export function allMenuItems(entries: readonly MenuEntry[]): MenuItem[] {
  const out: MenuItem[] = [];
  const walk = (list: readonly MenuEntry[]): void => {
    for (const entry of list) {
      if (entry.kind !== "item") continue;
      out.push(entry.item);
      if (entry.item.items !== undefined) walk(entry.item.items);
    }
  };
  walk(entries);
  return out;
}

export function checkedSignature(entries: readonly MenuEntry[]): string {
  return allMenuItems(entries)
    .filter((item) => item.checked !== undefined)
    .map((item) => `${item.id}:${item.checked === true ? "1" : "0"}`)
    .join("|");
}

export function containsActive(entries: readonly MenuEntry[], active: string | undefined): boolean {
  if (active === undefined) return false;
  for (const entry of entries) {
    if (entry.kind !== "item") continue;
    if (entry.item.id === active) return true;
    if (entry.item.items !== undefined && containsActive(entry.item.items, active)) return true;
  }
  return false;
}

export type MenuVariant = "default" | "dense";

export const isMarked = (item: MenuItem): boolean => item.checked !== undefined || item.radio !== undefined;

/** What choosing `item` leaves checked: a radio item turns its group's others off, and a checkbox only turns itself. */
export function chosenMarks(
  entries: readonly MenuEntry[],
  item: MenuItem,
  checkedOf: (item: MenuItem) => boolean,
): { readonly checked: boolean; readonly marks: Readonly<Record<string, boolean>> } | undefined {
  if (!isMarked(item)) return undefined;
  const checked = item.radio !== undefined || !checkedOf(item);
  const marks: Record<string, boolean> = {};
  for (const other of allMenuItems(entries)) {
    if (!isMarked(other)) continue;
    if (other.id === item.id) marks[other.id] = checked;
    else marks[other.id] = item.radio !== undefined && other.radio === item.radio ? false : checkedOf(other);
  }
  return { checked, marks };
}
