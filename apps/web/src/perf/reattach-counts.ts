import { guardedLocalStorage } from "../storage/guarded.ts";
import type { Backfill } from "../terminal/history-backfill.ts";

/**
 * How reattaches to a painted view ended on this device (#2033), counted locally for the /perf page: Doriterm sends no
 * telemetry, so this is how often a real gap happens against how often the history was made whole. Kept in
 * localStorage, so the page can be opened after the reconnects it counts.
 */
export interface ReattachCounts {
  /** Nothing had scrolled off: nothing to add. */
  readonly none: number;
  /** Lines had scrolled off and were all read back. */
  readonly recovered: number;
  /** The view's place lay beyond what the core gave back: output is missing, and the note says so. */
  readonly gap: number;
  /** Lines added to histories, in all. */
  readonly lines: number;
}

const KEY = "doriface.reattachCounts";
const ZERO: ReattachCounts = { none: 0, recovered: 0, gap: 0, lines: 0 };

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export function readReattachCounts(): ReattachCounts {
  let saved: unknown = null;
  try {
    saved = JSON.parse(guardedLocalStorage().getItem(KEY) ?? "null");
  } catch {
    // A value that is not JSON counts nothing: the next reattach writes a whole one over it.
  }
  if (typeof saved !== "object" || saved === null) return ZERO;
  const field = (name: keyof ReattachCounts): number => count(Reflect.get(saved, name));
  return { none: field("none"), recovered: field("recovered"), gap: field("gap"), lines: field("lines") };
}

export function countReattach(found: Backfill): void {
  const now = readReattachCounts();
  const added = found.kind === "none" ? 0 : found.lines.length;
  const next = { ...now, [found.kind]: now[found.kind] + 1, lines: now.lines + added };
  guardedLocalStorage().setItem(KEY, JSON.stringify(next));
}

export function resetReattachCounts(): void {
  guardedLocalStorage().removeItem(KEY);
}
