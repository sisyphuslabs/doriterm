import { object, str } from "../props.ts";

export interface NavSub {
  readonly id: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly icon: string | undefined;
}

export interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly icon: string | undefined;
  readonly count: string | undefined;
  readonly subs: readonly NavSub[];
}

const detailText = (value: unknown): string | undefined =>
  typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;

const countText = (value: unknown): string | undefined =>
  typeof value === "string"
    ? value === ""
      ? undefined
      : value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;

export function parseNavItems(value: unknown): readonly NavItem[] {
  if (!Array.isArray(value)) return [];
  const items: NavItem[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const id = str(record["id"]);
    if (id === undefined || id === "") continue;
    const subs: NavSub[] = [];
    if (Array.isArray(record["items"])) {
      for (const rawSub of record["items"]) {
        const subRecord = object(rawSub);
        if (subRecord === undefined) continue;
        const subId = str(subRecord["id"]);
        if (subId === undefined || subId === "") continue;
        subs.push({
          id: subId,
          label: str(subRecord["label"]) ?? subId,
          detail: detailText(subRecord["detail"]),
          icon: str(subRecord["icon"]),
        });
      }
    }
    items.push({
      id,
      label: str(record["label"]) ?? id,
      icon: str(record["icon"]),
      count: countText(record["count"]),
      subs,
    });
  }
  return items;
}

export type NavVariant = "pills" | "links";
