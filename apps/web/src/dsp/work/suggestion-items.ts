import { object, str } from "../props.ts";

export type SuggestionVariant = "chips" | "rows" | "cards";

export interface SuggestionItem {
  readonly index: number;
  readonly id: string;
  readonly text: string;
  readonly detail: string | undefined;
  readonly icon: string | undefined;
  readonly keys: readonly string[] | undefined;
}

const KEYCAP_SYMBOLS: Readonly<Record<string, string>> = {
  ctrl: "⌃",
  control: "⌃",
  alt: "⌥",
  option: "⌥",
  opt: "⌥",
  shift: "⇧",
  cmd: "⌘",
  command: "⌘",
  meta: "⌘",
  super: "⌘",
  win: "⌘",
  enter: "⏎",
  return: "⏎",
  esc: "esc",
  escape: "esc",
  tab: "⇥",
  backspace: "⌫",
  delete: "⌦",
  del: "⌦",
  space: "space",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  pageup: "⇞",
  pagedown: "⇟",
  home: "↖",
  end: "↘",
};

export function suggestionVariant(value: unknown): SuggestionVariant {
  return value === "rows" ? "rows" : value === "cards" ? "cards" : "chips";
}

export function suggestionKeycap(key: string): string {
  const lower = key.toLowerCase();
  const symbol = KEYCAP_SYMBOLS[lower];
  if (symbol !== undefined) return symbol;
  const functionKey = lower.length > 1 && lower.startsWith("f") && /^\d+$/.test(lower.slice(1));
  return functionKey || Array.from(key).length === 1 ? key.toUpperCase() : key;
}

export function parseSuggestionItems(value: unknown): readonly SuggestionItem[] {
  if (!Array.isArray(value)) return [];
  const items: SuggestionItem[] = [];
  for (const [index, rawItem] of value.entries()) {
    const item = object(rawItem);
    if (item === undefined) continue;
    const text = str(item["text"]);
    if (text === undefined || text === "") continue;
    const id = str(item["id"]);
    const detail = str(item["detail"]);
    const icon = str(item["icon"]);
    const rawKeys = item["keys"];
    items.push({
      index,
      id: id === undefined || id === "" ? text : id,
      text,
      detail: detail === undefined || detail === "" ? undefined : detail,
      icon: icon === undefined || icon === "" ? undefined : icon,
      keys: Array.isArray(rawKeys) ? rawKeys.filter((key): key is string => typeof key === "string") : undefined,
    });
  }
  return items;
}

export function suggestionKeycaps(keys: readonly string[] | undefined, index: number): readonly string[] {
  if (keys !== undefined) return keys.map(suggestionKeycap);
  return index < 9 ? [String(index + 1)] : [];
}
