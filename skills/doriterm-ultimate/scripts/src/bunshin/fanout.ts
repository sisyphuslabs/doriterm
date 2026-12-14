import type { FanoutResult as DialectFanoutResult } from "../dialect/fanout.ts";
import { FanoutDuplicateTargetError, FanoutOptionsError, FanoutTimeoutError } from "./errors.ts";
import { bindToSignal, type StandaloneMachine } from "./machine.ts";

export type FanoutTarget = StandaloneMachine | string;
export type FanoutOptions = {
  readonly tag?: string;
  readonly concurrency?: number;
  readonly dedup?: "none" | "first" | "reject";
  /** Each target's callback gets this long; past it, its row is a FanoutTimeoutError. */
  readonly timeoutSeconds?: number;
  /**
   * At the deadline the callback's signal is aborted. true (bunshin's default) moves on at once;
   * false waits for the callback before its lane takes the next target.
   */
  readonly cancelOnTimeout?: boolean;
};
export const FANOUT_OPTIONS = ["tag", "concurrency", "dedup", "timeoutSeconds", "cancelOnTimeout"];

export type FanoutContext = { readonly signal: AbortSignal };
export type FanoutResult<T> = DialectFanoutResult<T, Error>;
/** Runs `fire` after `ms` unless the returned cancel is called first. */
export type Schedule = (ms: number, fire: () => void) => () => void;

export const realSchedule: Schedule = (ms, fire) => {
  const timer = setTimeout(fire, ms);
  return () => clearTimeout(timer);
};

type Settled<T> =
  | { readonly kind: "fulfilled"; readonly value: T }
  | { readonly kind: "rejected"; readonly error: Error };

const said = (value: unknown): string =>
  typeof value === "string" ? JSON.stringify(value) : String(value);

/** bunshin's checks and messages, word for word. */
export const checkFanoutOptions = (options: FanoutOptions): void => {
  const width = options.concurrency;
  if (
    width !== undefined &&
    (Number.isNaN(width) ||
      (width !== Number.POSITIVE_INFINITY && (!Number.isInteger(width) || width <= 0)))
  ) {
    throw new FanoutOptionsError(
      `fanout concurrency must be a positive integer or Infinity (got ${said(width)})`,
      "pass a whole number above 0, or Infinity to run every target at once",
    );
  }
  const dedup: unknown = options.dedup ?? "none";
  if (dedup !== "none" && dedup !== "first" && dedup !== "reject") {
    throw new FanoutOptionsError(
      `fanout dedup must be "none", "first", or "reject" (got ${said(dedup)})`,
      'pass "first" to keep the first of each machine, "reject" to refuse repeats',
    );
  }
  const cancel: unknown = options.cancelOnTimeout;
  if (cancel !== undefined && typeof cancel !== "boolean") {
    throw new FanoutOptionsError(
      "fanout cancelOnTimeout must be a boolean",
      "pass true to abort a target that runs out, false to let it finish",
    );
  }
  const limit = options.timeoutSeconds;
  if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
    throw new FanoutOptionsError(
      `fanout timeoutSeconds must be a positive finite number (got ${said(limit)})`,
      "pass a number of seconds above 0, or leave it out for no limit",
    );
  }
};

const errorOf = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

// The outcome is fixed by whichever comes first, the work or the deadline. As bunshin's `iu`:
// with cancelOnTimeout (the default) the lane moves on; without it, it waits for the work.
const settle = async <T>(
  machine: StandaloneMachine,
  work: (machine: StandaloneMachine, context: FanoutContext) => Promise<T>,
  limit: { readonly ms: number; readonly said: string } | undefined,
  schedule: Schedule,
  cancelOnTimeout: boolean,
): Promise<Settled<T>> => {
  const controller = new AbortController();
  // As bunshin: with cancelOnTimeout the callback's machine refuses calls after the deadline.
  const given = cancelOnTimeout ? bindToSignal(machine, controller.signal) : machine;
  const running = new Promise<T>((started) => started(work(given, { signal: controller.signal })));
  const outcome = new Promise<Settled<T>>((done) => {
    const cancel =
      limit === undefined
        ? () => undefined
        : schedule(limit.ms, () => {
            controller.abort();
            done({
              kind: "rejected",
              error: new FanoutTimeoutError(machine.alias, machine.id, limit.said),
            });
          });
    running.then(
      (value) => done({ kind: "fulfilled", value }),
      (error: unknown) => done({ kind: "rejected", error: errorOf(error) }),
    );
    void running.finally(cancel).catch(() => undefined);
  });
  const settled = await outcome;
  if (!cancelOnTimeout) {
    await running.then(
      () => undefined,
      () => undefined,
    );
  }
  return settled;
};

export const runFanout = async <T>(
  resolved: readonly StandaloneMachine[],
  work: (machine: StandaloneMachine, context: FanoutContext) => Promise<T>,
  options: FanoutOptions,
  schedule: Schedule,
): Promise<FanoutResult<T>> => {
  const seconds = options.timeoutSeconds;
  const limit =
    seconds === undefined ? undefined : { ms: seconds * 1000, said: `timeoutSeconds ${seconds}` };
  const dedup = options.dedup ?? "none";
  const seen = new Set<string>();
  const skipped: { machine: string; reason: string }[] = [];
  const ready: StandaloneMachine[] = [];
  for (const machine of resolved) {
    if (machine.state !== "online") {
      skipped.push({ machine: machine.alias, reason: machine.state });
      continue;
    }
    const repeat = seen.has(machine.id);
    seen.add(machine.id);
    if (repeat && dedup === "reject")
      throw new FanoutDuplicateTargetError(machine.id, machine.alias);
    if (repeat && dedup === "first") skipped.push({ machine: machine.alias, reason: "duplicate" });
    else ready.push(machine);
  }
  const outcomes: Settled<T>[] = [];
  let next = 0;
  const lane = async (): Promise<void> => {
    for (let index = next++; index < ready.length; index = next++) {
      const machine = ready[index];
      if (machine !== undefined)
        outcomes[index] = await settle(
          machine,
          work,
          limit,
          schedule,
          options.cancelOnTimeout ?? true,
        );
    }
  };
  const width = Math.min(options.concurrency ?? Number.POSITIVE_INFINITY, ready.length);
  await Promise.all(Array.from({ length: width }, lane));
  const fulfilled = ready.flatMap((machine, index) => {
    const outcome = outcomes[index];
    return outcome?.kind === "fulfilled" ? [{ machine: machine.alias, value: outcome.value }] : [];
  });
  const rejected = ready.flatMap((machine, index) => {
    const outcome = outcomes[index];
    return outcome?.kind === "rejected" ? [{ machine: machine.alias, error: outcome.error }] : [];
  });
  return { fulfilled, rejected, skipped };
};
