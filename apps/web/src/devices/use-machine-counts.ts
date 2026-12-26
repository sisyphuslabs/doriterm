import { createContext, use, useEffect, useMemo, useState } from "react";
import { guardedLocalStorage } from "../storage/guarded.ts";
import type { MachineEntry } from "../roster/machine-entries.ts";
import { type CountsRead, type MachineCount, type ShownCount, shownCounts, type Tally } from "./machine-counts.ts";

/** What the workspace of core `core` has read; outside one nothing is, so rows show what this device kept, else COUNTING. */
export interface CountsSource extends CountsRead {
  readonly core: string;
  /** Why a machine's layout cannot be read at all, when it cannot; undefined otherwise (#5378). */
  readonly unreadable?: (machine: string | null) => string | undefined;
}

export const CountsReadContext = createContext<CountsSource>({ core: "", layout: () => false, terminals: false });

/** Where this device keeps each machine's last counts, per core, like the host facts (#3133). */
const storeKey = (core: string): string => `doriface.machine-counts.${core}`;

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

function loadKept(core: string): ReadonlyMap<string, Tally> {
  let raw: unknown;
  try {
    raw = JSON.parse(guardedLocalStorage().getItem(storeKey(core)) ?? "{}");
  } catch {
    // Something unreadable was stored: keep nothing, and the next count fills it again.
    return new Map();
  }
  if (typeof raw !== "object" || raw === null) return new Map();
  const kept = new Map<string, Tally>();
  for (const [id, value] of Object.entries(raw)) {
    if (typeof value !== "object" || value === null) continue;
    const spaces: unknown = Reflect.get(value, "spaces");
    const terminals: unknown = Reflect.get(value, "terminals");
    if (isCount(spaces) && isCount(terminals)) kept.set(id, { spaces, terminals });
  }
  return kept;
}

/** The machine a row names (null: this machine), as the sidebar's spaces name it. */
const machineOfEntry = (entry: MachineEntry): string | null => (entry.local ? null : entry.name);

/**
 * Each listed machine's counts for its row (#3226): counted from what the page read, else the last ones this device
 * counted for it, kept by the machine's permanent id so a rename or a reload keeps them; a machine never counted here
 * shows none until its layout is read.
 */
export function useMachineCounts(
  entries: readonly MachineEntry[],
  counted: ReadonlyMap<string | null, MachineCount>,
): ReadonlyMap<string | null, ShownCount> {
  const read = use(CountsReadContext);
  const { core } = read;
  const [kept, setKept] = useState(() => ({ core, tallies: loadKept(core) }));
  const tallies = kept.core === core ? kept.tallies : loadKept(core);
  const shown = useMemo(() => {
    const ids = new Map(entries.map((entry) => [machineOfEntry(entry), entry.core]));
    const keptOf = (machine: string | null) => {
      const id = ids.get(machine);
      return id === undefined ? undefined : tallies.get(id);
    };
    return shownCounts([...ids.keys()], counted, read, keptOf);
  }, [entries, counted, read, tallies]);
  // The counts read now, by permanent id: written only when one differs from what is kept, never on every render.
  const fresh = entries
    .flatMap((entry) => {
      const count = shown.get(machineOfEntry(entry));
      if (count?.counted !== true || count.spaces === undefined || count.terminals === undefined) return [];
      const was = tallies.get(entry.core);
      if (was?.spaces === count.spaces && was.terminals === count.terminals) return [];
      return [`${entry.core}\t${count.spaces}\t${count.terminals}`];
    })
    .join("\n");
  useEffect(() => {
    if (fresh === "") return;
    // From what is stored now, so counts another window kept since this one loaded stay.
    const next = new Map(loadKept(core));
    for (const [id = "", spaces, terminals] of fresh.split("\n").map((line) => line.split("\t")))
      next.set(id, { spaces: Number(spaces), terminals: Number(terminals) });
    guardedLocalStorage().setItem(storeKey(core), JSON.stringify(Object.fromEntries(next)));
    setKept({ core, tallies: next });
  }, [core, fresh]);
  return shown;
}
