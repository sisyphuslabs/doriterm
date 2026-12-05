import { base64urlEncode, type SessionInfo, SessionKind } from "@doriface/crypto";
import type { MeshRelayUsage, MeshRelayUsageRow } from "@doriface/protocol";
import { KEEP_DAYS, type UsageDay, type UsageRow, type UsageStore } from "./usage-store.ts";

export const QUARTER_MS = 15 * 60_000;
const RECENT_QUARTERS = 96;
const DAY_MS = 24 * 60 * 60_000;
/** Rows the status carries for the last 24 hours, the biggest first: a client reads the document every 10 s. */
const RECENT_ROWS = 50;

export interface UsagePeer {
  readonly peer: string;
  readonly kind: string;
}

const UNKNOWN: UsagePeer = { peer: "unknown", kind: "handshake" };

const pad = (value: number): string => String(value).padStart(2, "0");

/** The local calendar day of `ms`, as YYYY-MM-DD. */
export function dayOf(ms: number): string {
  const at = new Date(ms);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

const dayStart = (day: string): number => {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date).getTime();
};

/** The row a handshake names: the other end's Noise key, and its stream (`hc` when it names none), or a pairing. */
export function peerOfSession(info: Pick<SessionInfo, "kind" | "remoteStatic" | "stream">): UsagePeer {
  const peer = base64urlEncode(info.remoteStatic);
  if (info.kind !== SessionKind.Session) return { peer, kind: "pairing" };
  if (info.stream === "restore-owner") return { peer, kind: "restore" };
  return { peer, kind: info.stream ?? "hc" };
}

/** One session's count: bytes before its handshake named the peer wait here and go to that peer's row. */
export interface UsageTap {
  received(bytes: number): void;
  sent(bytes: number): void;
  label(peer: UsagePeer): void;
  /** The session closed: still unnamed, its bytes count as a handshake with an unknown peer. */
  end(): void;
}

/** A row as the meter adds to it in place: one session's bytes cost no allocation. */
type Count = { -readonly [K in keyof UsageRow]: UsageRow[K] };
type Rows = Map<string, Count>;

const keyOf = (peer: UsagePeer, relay: string): string => `${peer.peer}\n${peer.kind}\n${relay}`;

const add = (rows: Rows, id: string, peer: UsagePeer, relay: string, received: number, sent: number): void => {
  const row = rows.get(id);
  if (row === undefined) rows.set(id, { peer: peer.peer, kind: peer.kind, relay, received, sent });
  else {
    row.received += received;
    row.sent += sent;
  }
};

const addRow = (rows: Rows, row: UsageRow): void =>
  add(rows, keyOf(row, row.relay), row, row.relay, row.received, row.sent);

const slotOf = <K>(map: Map<K, Rows>, key: K): Rows => {
  const rows = map.get(key) ?? new Map();
  map.set(key, rows);
  return rows;
};

const totals = (rows: Iterable<UsageRow>): { received: number; sent: number } => {
  let received = 0;
  let sent = 0;
  for (const row of rows) {
    received += row.received;
    sent += row.sent;
  }
  return { received, sent };
};

export interface UsageMeterOptions {
  /** The origin of the relay this host's sessions run through. */
  readonly relay: string;
  readonly store: UsageStore;
  readonly now?: (() => number) | undefined;
}

/**
 * Counts the bytes this host passes through its relay, on this host only: 15-minute quarters for the last 24 hours in
 * memory, and day totals for the last {@link KEEP_DAYS} days, which {@link flush} keeps in the state dir.
 */
export class UsageMeter {
  readonly #relay: string;
  readonly #store: UsageStore;
  readonly #now: () => number;
  readonly #startedAt: number;
  readonly #quarters = new Map<number, Rows>();
  readonly #days = new Map<string, Rows>();
  #changed = false;
  /** The quarter now counting, and its rows and its day's, so a count computes neither the day nor a map lookup. */
  #quarter = Number.NaN;
  #inQuarter: Rows = new Map();
  #inDay: Rows = new Map();

  constructor(options: UsageMeterOptions) {
    this.#relay = options.relay;
    this.#store = options.store;
    this.#now = options.now ?? Date.now;
    this.#startedAt = this.#now();
    for (const day of options.store.load()) {
      const rows: Rows = new Map();
      for (const row of day.rows) addRow(rows, row);
      this.#days.set(day.day, rows);
    }
  }

  /** A count for one session; `peer` names it at once when the caller already knows who and what for. */
  tap(peer?: UsagePeer, relay: string = this.#relay): UsageTap {
    let named = peer;
    let id = peer === undefined ? "" : keyOf(peer, relay);
    let ended = false;
    const held = { received: 0, sent: 0 };
    const count = (received: number, sent: number): void => {
      if (ended) return;
      if (named === undefined) {
        held.received += received;
        held.sent += sent;
      } else this.#add(id, named, relay, received, sent);
    };
    const label = (by: UsagePeer): void => {
      if (ended || named !== undefined) return;
      named = by;
      id = keyOf(by, relay);
      if (held.received + held.sent > 0) this.#add(id, by, relay, held.received, held.sent);
    };
    return {
      received: (bytes) => count(bytes, 0),
      sent: (bytes) => count(0, bytes),
      label,
      end: () => {
        label(UNKNOWN);
        ended = true;
      },
    };
  }

  #add(id: string, peer: UsagePeer, relay: string, received: number, sent: number): void {
    const now = this.#now();
    const quarter = now - (now % QUARTER_MS);
    // Local midnight falls on a quarter's start in every time zone (offsets are whole quarters), so a quarter has one day.
    if (quarter !== this.#quarter) {
      this.#quarter = quarter;
      this.#inQuarter = slotOf(this.#quarters, quarter);
      this.#inDay = slotOf(this.#days, dayOf(now));
    }
    add(this.#inQuarter, id, peer, relay, received, sent);
    add(this.#inDay, id, peer, relay, received, sent);
    this.#changed = true;
  }

  #prune(): void {
    const now = this.#now();
    const oldestQuarter = Math.floor(now / QUARTER_MS) * QUARTER_MS - (RECENT_QUARTERS - 1) * QUARTER_MS;
    for (const quarter of this.#quarters.keys()) if (quarter < oldestQuarter) this.#quarters.delete(quarter);
    const oldestDay = dayOf(now - (KEEP_DAYS - 1) * DAY_MS);
    for (const day of this.#days.keys()) if (day < oldestDay) this.#days.delete(day);
  }

  #sortedDays(): readonly [string, Rows][] {
    this.#prune();
    return [...this.#days].toSorted(([a], [b]) => (a < b ? -1 : 1));
  }

  /** What the status and `relay usage` show; `names` gives a peer the name this host knows it by now. */
  snapshot(names: (peer: string) => string | undefined = () => undefined): MeshRelayUsage {
    const days = this.#sortedDays();
    const quarters = [...this.#quarters].toSorted(([a], [b]) => a - b);
    const recent: Rows = new Map();
    for (const [, rows] of quarters) for (const row of rows.values()) addRow(recent, row);
    const rows: MeshRelayUsageRow[] = [...recent.values()]
      .toSorted((a, b) => b.received + b.sent - (a.received + a.sent))
      .slice(0, RECENT_ROWS)
      .map(({ peer, kind, relay, received, sent }) => ({
        peer,
        name: names(peer) ?? null,
        kind,
        relay,
        received,
        sent,
      }));
    const oldest = days[0];
    return {
      since: new Date(oldest === undefined ? this.#startedAt : dayStart(oldest[0])).toISOString(),
      recent: rows,
      quarters: quarters.map(([at, inQuarter]) => {
        const { received, sent } = totals(inQuarter.values());
        return { at: new Date(at).toISOString(), received, sent };
      }),
      days: days.map(([day, inDay]) => {
        const { received, sent } = totals(inDay.values());
        return { day, received, sent };
      }),
    };
  }

  flush(): void {
    if (!this.#changed) return;
    const days: UsageDay[] = this.#sortedDays().map(([day, rows]) => ({ day, rows: [...rows.values()] }));
    this.#store.save(days);
    this.#changed = false;
  }
}
