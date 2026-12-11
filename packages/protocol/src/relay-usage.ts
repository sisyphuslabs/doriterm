import { isJsonObject } from "./json.ts";
import { readUplink } from "./mesh-status-extras.ts";
import type { MeshUplink } from "./mesh-status.ts";
import {
  listOf,
  nullable,
  objectOf,
  type Reader,
  readCount,
  readString,
  readTime,
  when,
} from "./mesh-status-guards.ts";

/**
 * The bytes this host passed through a relay, as it counts them on its own: the ciphertext DATA payload of each relay
 * session, the unit the relay's ACK and CREDIT count. Lengths only; the host never reads what the bytes carry, and the
 * numbers stay on the host and the clients that read its status.
 */
export type MeshRelayUsageRow = {
  /** The other end's Noise key (base64url), or `unknown` for a session that ended before its handshake named it. */
  readonly peer: string;
  /** The paired device's or mesh member's name as this host knows it now; null when it knows none. */
  readonly name: string | null;
  /** What the session was for: `hc`, `mesh`, `push`, `mcp`, `roster`, `attached`, `restore`, `pairing`, `handshake`. */
  readonly kind: string;
  readonly relay: string;
  readonly received: number;
  readonly sent: number;
};

/** One 15-minute quarter (`at` is its start) or one local day (`day`, YYYY-MM-DD) of every row added up. */
export type MeshRelayUsageQuarter = { readonly at: string; readonly received: number; readonly sent: number };
export type MeshRelayUsageDay = { readonly day: string; readonly received: number; readonly sent: number };

export type MeshRelayUsage = {
  /** When the oldest count it holds began. */
  readonly since: string;
  /** The last 24 hours by peer, stream and relay, the biggest first. */
  readonly recent: readonly MeshRelayUsageRow[];
  /** The last 24 hours by quarter, oldest first; quarters with nothing are left out. */
  readonly quarters: readonly MeshRelayUsageQuarter[];
  /** Up to the last 35 days, oldest first. */
  readonly days: readonly MeshRelayUsageDay[];
};

const readDay = when((value): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value));

const readRow = objectOf<MeshRelayUsageRow>({
  peer: readString,
  name: nullable(readString),
  kind: readString,
  relay: readString,
  received: readCount,
  sent: readCount,
});

/** The usage in its form, or undefined when it has another. */
export const readRelayUsage: Reader<MeshRelayUsage> = objectOf<MeshRelayUsage>({
  since: readTime,
  recent: listOf(readRow),
  quarters: listOf(objectOf<MeshRelayUsageQuarter>({ at: readTime, received: readCount, sent: readCount })),
  days: listOf(objectOf<MeshRelayUsageDay>({ day: readDay, received: readCount, sent: readCount })),
});

/**
 * The document each host writes on its own core with what it passed through its relay, in a mesh or not: `usage` is
 * null on a host that keeps no uplink (`--local-only`, no relay). A host that predates it writes none, which reads as
 * no document. Any client can overwrite a herdr document, so a reader shows it and decides nothing on it.
 */
export const RELAY_USAGE_DOC = "doriface-relay-usage";

export type RelayUsageDoc = {
  readonly v: 1;
  /** The hostId of the host that wrote it. */
  readonly self: string;
  readonly usage: MeshRelayUsage | null;
  /** The relay's state even before a first mesh join commits. Older hosts omit it. */
  readonly uplink?: MeshUplink;
};

const readRelayUsageDoc = objectOf<Omit<RelayUsageDoc, "uplink">>({
  v: when((value): value is 1 => value === 1),
  self: readString,
  usage: nullable(readRelayUsage),
});

/** The document in its form, or undefined for none, another version, or another form. */
export function parseRelayUsageDoc(value: unknown): RelayUsageDoc | undefined {
  const doc = readRelayUsageDoc(value);
  if (doc === undefined || !isJsonObject(value) || value["uplink"] === undefined) return doc;
  const uplink = readUplink(value["uplink"]);
  return uplink === undefined ? undefined : { ...doc, uplink };
}

const KIND_WORDS: Readonly<Record<string, string>> = {
  hc: "Terminal",
  mesh: "Mesh sync",
  push: "Notifications",
  mcp: "MCP",
  roster: "Machine list",
  attached: "Attached machine",
  restore: "Restore",
  pairing: "Pairing",
  handshake: "Handshake",
  other: "Other",
};

/** What a row was for, in words; a kind a newer host added reads as itself. */
export const relayUsageKindWord = (kind: string): string => KIND_WORDS[kind] ?? kind;

/** A byte count as people read it, in 1000s: `512 B`, `1.2 kB`, `34 MB`. */
export function formatBytes(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  // Compared as it will be shown, so 999,950 bytes reads 1.0 MB rather than 1000 kB.
  while (Math.round(value) >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const tenths = Math.round(value * 10) / 10;
  const shown = unit === 0 || tenths >= 10 ? Math.round(value).toString() : tenths.toFixed(1);
  return `${shown} ${units[unit]}`;
}
