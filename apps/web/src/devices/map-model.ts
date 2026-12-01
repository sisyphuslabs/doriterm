import type { DeviceRow, MachineRow } from "./devices-model.ts";

/** How the map draws a link, from its node's state: the legend names exactly these. */
export type LinkTone = "in-use" | "standby" | "connecting" | "login" | "unreachable";

export const TONE_LABEL: Readonly<Record<LinkTone, string>> = {
  "in-use": "In use",
  standby: "Standby",
  connecting: "Connecting",
  login: "Needs login",
  unreachable: "Unreachable",
};

const LEGEND_ORDER: readonly LinkTone[] = ["in-use", "standby", "connecting", "login", "unreachable"];

/** Links that keep moving: work flowing, or a connection being made. Everything else is still. */
const MOVING: ReadonlySet<LinkTone> = new Set(["in-use", "connecting"]);

/** Moving links are capped; past the cap a link keeps its colour and dash, only its motion is left out. */
export const MAX_MOVING = 24;

export const machineTone = (row: MachineRow): LinkTone => {
  switch (row.state) {
    case "connected":
      return (row.terminals ?? 0) > 0 ? "in-use" : "standby";
    case "connecting":
      return "connecting";
    case "needs_login":
      return "login";
    case "unreachable":
      return "unreachable";
  }
};

/** A phone or browser holding a session now is in use; one that is idle, or whose host does not say, stands by. */
export const deviceTone = (row: DeviceRow): LinkTone => (row.state === "online" ? "in-use" : "standby");

export interface MapItem {
  readonly id: string;
  readonly name: string;
  readonly tone: LinkTone;
}

/** A paired device's id on the map, kept apart from machine ids, which come from another namespace. */
export const deviceKey = (id: string): string => `device:${id}`;

export function mapItems(machines: readonly MachineRow[], devices: readonly DeviceRow[]): MapItem[] {
  return [
    ...machines.map((row) => ({ id: row.id, name: row.name, tone: machineTone(row) })),
    ...devices.map((row) => ({ id: deviceKey(row.id), name: row.name, tone: deviceTone(row) })),
  ];
}

/** The ids whose link moves: the first MAX_MOVING moving links in map order. */
export function movingIds(items: readonly MapItem[]): ReadonlySet<string> {
  return new Set(
    items
      .filter((item) => MOVING.has(item.tone))
      .slice(0, MAX_MOVING)
      .map((item) => item.id),
  );
}

/** The legend's entries: only the tones on the map now, in a fixed order. */
export function legendTones(items: readonly MapItem[]): readonly LinkTone[] {
  const shown = new Set(items.map((item) => item.tone));
  return LEGEND_ORDER.filter((tone) => shown.has(tone));
}

/** Whether a name matches the find field: every word of the query appears in it, case aside. */
export function matches(name: string, query: string): boolean {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const lower = name.toLowerCase();
  return words.every((word) => lower.includes(word));
}
