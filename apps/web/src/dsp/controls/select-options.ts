import { hasGlyph } from "../icons.tsx";
import { nonEmpty, object, str } from "../props.ts";

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly icon: string | undefined;
  readonly group: string | undefined;
  readonly disabled: boolean;
}

export interface SelectGroup {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

/** The groups the options fall into in the order they first appear, each named by `labels` when it has a name for it. */
/**
 * A name hasGlyph rejects (e.g. an unrecognized provider mark) falls back to the same neutral "cpu" glyph the
 * extension's own providerIcon() already promises server-side, rather than a blank space the width of an icon.
 */
export function groupGlyphName(icon: string | undefined): string {
  return icon !== undefined && hasGlyph(icon) ? icon : "cpu";
}

export function selectGroups(
  options: readonly SelectOption[],
  labels: Readonly<Record<string, unknown>> | undefined,
): readonly SelectGroup[] {
  const counts = new Map<string, number>();
  for (const option of options) {
    if (option.group !== undefined) counts.set(option.group, (counts.get(option.group) ?? 0) + 1);
  }
  return [...counts].map(([id, count]) => ({ id, label: nonEmpty(labels?.[id]) ?? id, count }));
}

/** The group tab a tabbed list shows: every group while a query is typed, else the tab picked, else the current option's own. */
export function selectTab(
  groups: readonly SelectGroup[],
  picked: string | null | undefined,
  currentGroup: string | undefined,
  query: string,
): string | null {
  if (query !== "") return null;
  const wanted = picked === undefined ? (currentGroup ?? null) : picked;
  return groups.some((group) => group.id === wanted) ? wanted : null;
}

/** Whether a tabbed list on a phone still asks for a provider: until one is picked, and while no query is typed. */
export function selectChoosesGroup(
  compact: boolean,
  tabbed: boolean,
  picked: string | null | undefined,
  query: string,
): boolean {
  return compact && tabbed && query === "" && picked === undefined;
}

export interface SelectTextPart {
  readonly text: string;
  readonly hit: boolean;
}

export function parseSelectOptions(value: unknown): readonly SelectOption[] {
  if (!Array.isArray(value)) return [];
  const options: SelectOption[] = [];
  for (const raw of value) {
    if (typeof raw === "string") {
      options.push({
        value: raw,
        label: raw,
        detail: undefined,
        icon: undefined,
        group: undefined,
        disabled: false,
      });
      continue;
    }
    const record = object(raw);
    if (record === undefined) continue;
    const optionValue = str(record["value"]);
    if (optionValue === undefined) continue;
    options.push({
      value: optionValue,
      label: nonEmpty(record["label"]) ?? optionValue,
      detail: nonEmpty(record["detail"]),
      icon: nonEmpty(record["icon"]),
      group: nonEmpty(record["group"]),
      disabled: record["disabled"] === true,
    });
  }
  return options;
}

const lowerChar = (char: string): string => Array.from(char.toLowerCase())[0] ?? char;

export function selectMatchIndices(text: string, query: string): readonly number[] {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  const chars = Array.from(text);
  const haystack = chars.map(lowerChar);
  const needle = Array.from(trimmed).map(lowerChar);
  for (let at = 0; at + needle.length <= haystack.length; at += 1) {
    if (needle.every((char, offset) => haystack[at + offset] === char)) {
      return Array.from({ length: needle.length }, (_, offset) => at + offset);
    }
  }
  const hits: number[] = [];
  let from = 0;
  for (const char of needle) {
    const at = haystack.indexOf(char, from);
    if (at < 0) return [];
    hits.push(at);
    from = at + 1;
  }
  return hits;
}

export function markSelectLabel(text: string, query: string): readonly SelectTextPart[] {
  const chars = Array.from(text);
  const hits = selectMatchIndices(text, query);
  if (hits.length === 0) return chars.length === 0 ? [] : [{ text, hit: false }];
  const marks = new Set(hits);
  const parts: SelectTextPart[] = [];
  let start = 0;
  let current = marks.has(0);
  for (let index = 1; index <= chars.length; index += 1) {
    const hit = index < chars.length && marks.has(index);
    if (index === chars.length || hit !== current) {
      parts.push({ text: chars.slice(start, index).join(""), hit: current });
      start = index;
      current = hit;
    }
  }
  return parts;
}

export function selectActiveValue(
  options: readonly SelectOption[],
  value: string | undefined,
  active: string | undefined,
): string | undefined {
  if (active !== undefined && options.some((option) => option.value === active)) return active;
  return value;
}

export function selectCountLabel(shown: number, total: unknown, query: string): string | undefined {
  if (query === "") return undefined;
  const totalCount = typeof total === "number" && Number.isFinite(total) && total >= 0 ? Math.trunc(total) : undefined;
  return totalCount !== undefined && totalCount !== shown ? `${shown} of ${totalCount}` : String(shown);
}

export function selectEmptyText(empty: unknown, search: boolean, query: string): string {
  const given = nonEmpty(empty);
  if (given !== undefined) return given;
  return search && query !== "" ? "No matches" : "No options";
}
