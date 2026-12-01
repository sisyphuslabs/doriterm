import type { ListedSpace } from "../workspace/model.ts";

/** What a connected machine's row says while none of its counts is known yet: never a number (#3226). */
export const COUNTING = "Counting…";

/** What a connected machine's row counts: its spaces, and the live terminals their tabs show. */
export interface MachineCount {
  readonly spaces: number;
  readonly terminals: number;
  /** Its first space's key, in sidebar order. */
  readonly first: string | undefined;
}

/** A machine's counts as this device last saw them, kept for the next time they are not known. */
export interface Tally {
  readonly spaces: number;
  readonly terminals: number;
}

/** What the page has read: each machine's layout document (null: this machine), and the terminal feed. */
export interface CountsRead {
  readonly layout: (machine: string | null) => boolean;
  readonly terminals: boolean;
}

/** A row's counts: each one counted now, else kept from an earlier count, else undefined (not known). */
export interface ShownCount {
  readonly spaces: number | undefined;
  readonly terminals: number | undefined;
  readonly first: string | undefined;
  /** Both counted from what was read now, so they may replace what is kept. */
  readonly counted: boolean;
}

/** Counts per machine (null: this machine) from the sidebar's spaces; `live` says whether a terminal runs now. */
export function machineCounts(
  spaces: readonly ListedSpace[],
  live: (address: string) => boolean,
): ReadonlyMap<string | null, MachineCount> {
  const counts = new Map<string | null, { spaces: number; terminals: Set<string>; first: string | undefined }>();
  for (const space of spaces) {
    const machine = space.machine ?? null;
    const count = counts.get(machine) ?? { spaces: 0, terminals: new Set<string>(), first: space.id };
    count.spaces += 1;
    for (const address of space.addresses) if (live(address)) count.terminals.add(address);
    counts.set(machine, count);
  }
  return new Map(
    [...counts].map(([machine, c]) => [machine, { spaces: c.spaces, terminals: c.terminals.size, first: c.first }]),
  );
}

/**
 * What each machine's row may count. A machine missing from the sidebar's spaces has none only once its layout was read
 * (and has no live terminal only once the feed was read too); before that, a layout still loading after a reload or a
 * reconnect is not a zero, so the row keeps the count it had, or says nothing until one is known (#3226).
 */
export function shownCounts(
  machines: readonly (string | null)[],
  counted: ReadonlyMap<string | null, MachineCount>,
  read: CountsRead,
  kept: (machine: string | null) => Tally | undefined,
): ReadonlyMap<string | null, ShownCount> {
  return new Map(
    machines.map((machine) => {
      const now = counted.get(machine);
      const was = kept(machine);
      const layoutRead = read.layout(machine);
      // A terminal is counted through the tab that shows it, so its count waits for the layout as well as the feed.
      const terminalsRead = layoutRead && read.terminals;
      const shown: ShownCount = {
        spaces: layoutRead ? (now?.spaces ?? 0) : was?.spaces,
        terminals: terminalsRead ? (now?.terminals ?? 0) : was?.terminals,
        first: now?.first,
        counted: terminalsRead,
      };
      return [machine, shown];
    }),
  );
}
