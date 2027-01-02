import { type FactsOf, processFacts, processStarts } from "./process-facts.ts";
import type { ResumeStore } from "./records.ts";

/** How long an owner may be gone before its record goes: one that exited as the terminal ended still resumes. */
export const OWNER_EXIT_GRACE_MS = 2_000;

export interface OwnerSweepOptions {
  readonly store: ResumeStore;
  /** The terminals that live: a record whose owner is gone while its terminal lives on is over. */
  readonly alive: () => Iterable<string>;
  /** How a test reads a process; the host asks for all of them at once. */
  readonly factsOf?: FactsOf | undefined;
  readonly graceMs?: number | undefined;
  readonly everyMs?: number | undefined;
  readonly log: (line: string) => void;
}

/** Looks every so often for records whose owner is gone while its terminal lives on; one the terminal's end took keeps. */
export function sweepOwners(options: OwnerSweepOptions): { forget(address: string): void; stop(): void } {
  const { store, log } = options;
  const factsOf = options.factsOf ?? processFacts;
  /** When each record's owner was first seen gone. */
  const gone = new Map<string, number>();
  let stopped = false;
  const sweep = async (): Promise<void> => {
    const owners = [...options.alive()].flatMap((address) => {
      const record = store.entry(address)?.record;
      return record === undefined ? [] : [{ address, record }];
    });
    if (owners.length === 0) return;
    const startedByPid =
      options.factsOf === undefined ? await processStarts(owners.map(({ record }) => record.pid)) : undefined;
    const facts =
      startedByPid === undefined
        ? await Promise.all(owners.map(({ record }) => factsOf(record.pid, { cwd: false })))
        : undefined;
    owners.forEach(({ address, record }, index) => {
      const ownerStarted = startedByPid !== undefined ? startedByPid.get(record.pid) : facts?.[index]?.started;
      if (ownerStarted !== undefined && ownerStarted === record.started) gone.delete(address);
      else if (!gone.has(address)) gone.set(address, Date.now());
      else if (Date.now() - (gone.get(address) ?? 0) >= (options.graceMs ?? OWNER_EXIT_GRACE_MS)) {
        gone.delete(address);
        store.clear(address, record.pid);
      }
    });
  };
  let sweeping = false;
  const timer = setInterval(() => {
    if (sweeping || stopped) return;
    sweeping = true;
    sweep()
      .catch((error: unknown) => log(`resume: looking for owners: ${String(error)}`))
      .finally(() => (sweeping = false));
  }, options.everyMs ?? 500);
  timer.unref();
  return {
    forget: (address) => void gone.delete(address),
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
