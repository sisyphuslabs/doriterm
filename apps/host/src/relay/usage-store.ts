import { join } from "node:path";
import { isRecord, readJson, writePrivateJson } from "../state/files.ts";

/** The day totals in the state dir; the 15-minute quarters live in memory only. */
export const USAGE_FILE = "relay-usage.json";
export const KEEP_DAYS = 35;
/** Rows one day keeps; past it the smallest fold into one `other` row, so the file stays small whoever connects. */
export const MAX_ROWS_PER_DAY = 200;

export interface UsageRow {
  readonly peer: string;
  readonly kind: string;
  readonly relay: string;
  readonly received: number;
  readonly sent: number;
}

export interface UsageDay {
  readonly day: string;
  readonly rows: readonly UsageRow[];
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

function rowOf(value: unknown): UsageRow | undefined {
  if (!isRecord(value)) return undefined;
  const { peer, kind, relay, received, sent } = value;
  if (typeof peer !== "string" || typeof kind !== "string" || typeof relay !== "string") return undefined;
  if (!isCount(received) || !isCount(sent)) return undefined;
  return { peer, kind, relay, received, sent };
}

function dayOf(value: unknown): UsageDay | undefined {
  if (!isRecord(value) || !isDay(value["day"]) || !Array.isArray(value["rows"])) return undefined;
  const rows = value["rows"].flatMap((row: unknown) => rowOf(row) ?? []);
  return { day: value["day"], rows };
}

function bounded(rows: readonly UsageRow[]): readonly UsageRow[] {
  if (rows.length <= MAX_ROWS_PER_DAY) return rows;
  const sorted = rows.toSorted((a, b) => b.received + b.sent - (a.received + a.sent));
  const kept = sorted.slice(0, MAX_ROWS_PER_DAY - 1);
  const folded = sorted.slice(MAX_ROWS_PER_DAY - 1);
  const other = { peer: "other", kind: "other", relay: "other", received: 0, sent: 0 };
  for (const row of folded) {
    other.received += row.received;
    other.sent += row.sent;
  }
  return [...kept, other];
}

/**
 * `relay-usage.json`: the day totals of the last {@link KEEP_DAYS} days, replaced atomically on each save. A missing
 * file reads as no days; one that is not readable reads as none too, is said once in the log, and the next save
 * replaces it, so a broken file never stops the host or the count.
 */
export class UsageStore {
  readonly #path: string;
  readonly #log: (line: string) => void;

  constructor(stateDir: string, log: (line: string) => void) {
    this.#path = join(stateDir, USAGE_FILE);
    this.#log = log;
  }

  load(): readonly UsageDay[] {
    let value: unknown;
    try {
      value = readJson(this.#path);
    } catch (error) {
      this.#log(`relay usage: cannot read ${USAGE_FILE}, counting from now: ${String(error)}`);
      return [];
    }
    if (value === undefined) return [];
    if (!isRecord(value) || value["v"] !== 1 || !Array.isArray(value["days"])) {
      this.#log(`relay usage: ${USAGE_FILE} has another form, counting from now`);
      return [];
    }
    return value["days"].flatMap((day: unknown) => dayOf(day) ?? []).slice(-KEEP_DAYS);
  }

  save(days: readonly UsageDay[]): void {
    const kept = days.slice(-KEEP_DAYS).map((day) => ({ day: day.day, rows: bounded(day.rows) }));
    writePrivateJson(this.#path, { v: 1, days: kept });
  }
}
