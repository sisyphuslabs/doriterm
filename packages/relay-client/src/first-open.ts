/** One of the sockets a best-of-N relay dial opens in parallel. */
export interface Entrant<T extends object> {
  /** Resolves once the socket is open; rejects when it never opens. */
  readonly opened: Promise<T>;
  /** Whether the open socket was let in, rather than opened only to be closed with a refusal. */
  admitted(value: T): Promise<boolean>;
  /** Closes a socket that lost, or that opened after the race was decided. */
  discard(value: T): void;
}

export interface RaceOptions {
  /** How long after the first refusal a socket still opening may take to be let in instead. */
  readonly graceMs: number;
  /** Runs `run` after `ms`; the returned function cancels it. Real timers unless a test passes its own. */
  readonly after?: (ms: number, run: () => void) => () => void;
  /** The caller's cancellation: every socket is discarded and the race rejects with its reason. */
  readonly signal?: AbortSignal | undefined;
}

function realAfter(ms: number, run: () => void): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

function cancelledBy(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new Error("the relay session was cancelled");
}

/**
 * Keeps the first entrant that opens and is let in, and discards the others. Opening already took a round trip to the
 * Room, so the first to open needs no second one to show that it is near (#1271).
 *
 * A refused entrant opens too, and often first, since the relay's edge can refuse without asking the Room. It is kept
 * only when nothing better comes: once every other entrant has failed or was refused, or `graceMs` after the first
 * refusal, since a socket to a port the network silently drops never opens and would otherwise hold the refusal until
 * its connect timeout (#1437). When every entrant fails to open, the race rejects with the first entrant's error.
 */
export function raceFirstOpen<T extends object>(entrants: readonly Entrant<T>[], options: RaceOptions): Promise<T> {
  const { signal, after = realAfter } = options;
  return new Promise<T>((resolve, reject) => {
    /** Every open socket, with how to discard it. */
    const open = new Map<T, () => void>();
    const errors: unknown[] = [];
    let decided = false;
    let waiting = entrants.length;
    let refused: T | undefined;
    let cancelGrace: (() => void) | undefined;
    function finish(kept: T | undefined, error?: unknown): void {
      if (decided) return;
      decided = true;
      cancelGrace?.();
      signal?.removeEventListener("abort", onAbort);
      for (const [value, discard] of open) if (value !== kept) discard();
      if (kept === undefined) reject(error);
      else resolve(kept);
    }
    function onAbort(): void {
      if (signal !== undefined) finish(undefined, cancelledBy(signal));
    }
    /** An entrant is out: it failed to open, or it was refused. */
    function out(): void {
      waiting -= 1;
      if (waiting === 0) finish(refused, errors[0]);
      else if (refused !== undefined) cancelGrace ??= after(options.graceMs, () => finish(refused));
    }
    async function run(entrant: Entrant<T>, index: number): Promise<void> {
      let value: T;
      try {
        value = await entrant.opened;
      } catch (error) {
        errors[index] = error;
        if (!decided) out();
        return;
      }
      if (decided) return entrant.discard(value);
      open.set(value, () => entrant.discard(value));
      if (await entrant.admitted(value)) return finish(value);
      if (decided) return;
      refused ??= value;
      out();
    }
    if (signal?.aborted === true) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    entrants.forEach((entrant, index) => void run(entrant, index));
  });
}
