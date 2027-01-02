import type { HcConnection } from "@doriface/client";
import { useMemo, useSyncExternalStore } from "react";
import { type Roster } from "./roster.ts";
import { type RosterSnapshot } from "./roster-snapshot.ts";
import { rosterFor } from "./rosters.ts";

/**
 * Whether `after` draws what `before` drew: a told machine.list answer that found the same machines, with no machine in
 * its redial grace and no error on either side, moves only the read count and the read time. Neither is drawn: the
 * time is read only for a held machine's grace (`graceViews`), and the count only for whether any read is in yet.
 */
function drawsTheSame(before: RosterSnapshot, after: RosterSnapshot): boolean {
  const [was, now] = [before.machines, after.machines];
  return (
    after.terminals === before.terminals &&
    after.order === before.order &&
    after.docsLanded === before.docsLanded &&
    was.listed > 0 &&
    was.error === undefined &&
    now.error === undefined &&
    was.held.size === 0 &&
    now.held.size === 0 &&
    JSON.stringify(was.views) === JSON.stringify(now.views)
  );
}

const drawn = new WeakMap<Roster, { readonly seen: RosterSnapshot; readonly shown: RosterSnapshot }>();

/**
 * The roster's snapshot as its surfaces draw it: the one before while the roster only counted another read that found
 * the same machines, so the 10 s read re-renders nothing when nothing changed (R3 C4). The roster itself still counts
 * and tells every read; what waits on the count reads `roster.snapshot` (use-dead-panes.ts).
 */
export function shownSnapshot(roster: Roster): RosterSnapshot {
  const next = roster.snapshot;
  const last = drawn.get(roster);
  if (last?.seen === next) return last.shown;
  const shown = last !== undefined && drawsTheSame(last.shown, next) ? last.shown : next;
  drawn.set(roster, { seen: next, shown });
  return shown;
}

/** The shared roster of the core this connection reaches, and its snapshot as of this render (`shownSnapshot`). */
export function useRoster(connection: HcConnection): { readonly roster: Roster; readonly snapshot: RosterSnapshot } {
  const roster = useMemo(() => rosterFor(connection), [connection]);
  const snapshot = useSyncExternalStore(roster.subscribeDisplay, () => shownSnapshot(roster));
  return { roster, snapshot };
}
