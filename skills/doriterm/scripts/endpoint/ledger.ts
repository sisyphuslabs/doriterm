import {
  SETTLED_RETENTION_MS,
  type InvokeRequest,
  type Outcome,
  type WireError,
} from "../src/bunshin/wire.ts";
import type { ArtifactStore } from "./artifacts.ts";
import { pause, type Clock } from "./clock.ts";
import { NoExecSlotError } from "./exec-slots.ts";
import { outcomeOf, wireErrorJson } from "./outcome.ts";
import { resultBody } from "./result-body.ts";
import type { Settlement, Store } from "./store.ts";

const SAVE_AGAIN_MS = 5_000;
// A caller that heard in-flight asks again within seconds.
const REFUSED_KEEP_MS = 60_000;

export type Handler = (args: unknown) => Promise<unknown>;

export type LedgerDeps = {
  readonly store: Store;
  readonly artifacts: ArtifactStore;
  readonly clock: Clock;
  readonly machineId: string;
  /** Hears of a purge the store refused; the next call tries again. */
  readonly tell?: (error: unknown) => void;
  /** Runs once an op's outcome is saved, with its row, so the worker can tell when it went idle. */
  readonly onSettled?: (rowId: string) => void;
};

export type Admission =
  | { readonly ok: true; readonly outcome: Outcome }
  | { readonly ok: false; readonly error: WireError };

type Claim = "run" | "known" | WireError;

// bunshin's TerminalInvokeError, RestartInvokeError and policy errors carry an own string `code`,
// and a terminal failure that still has a frame (`stdin_activity_timeout`) an own `result`; both
// travel in `data`, with the dialect's `kind` and `hint`, so the caller can rebuild the error.
const ownCode = (error: unknown): { readonly data?: Readonly<Record<string, unknown>> } => {
  if (typeof error !== "object" || error === null || !Object.hasOwn(error, "code")) return {};
  if (typeof Reflect.get(error, "code") !== "string") return {};
  const own = ["code", "kind", "hint", "result"].filter((key) => Object.hasOwn(error, key));
  return { data: Object.fromEntries(own.map((key) => [key, Reflect.get(error, key)])) };
};

const rowKey = (request: InvokeRequest): string =>
  request.effect === "read" ? request.requestId : request.opId;

const failure = (error: unknown): WireError => ({
  code: error instanceof NoExecSlotError ? "exec_slots_full" : "invocation_failed",
  name: error instanceof Error ? error.name : "Error",
  message: error instanceof Error ? error.message : String(error),
  ...ownCode(error),
});

// The ledger rules of design.md. A mutate op is one row per opId; a read op is one row per request
// id, as bunshin's op-ledger.ts never ledgers reads and its durable store keys them by request id,
// so a new request for a read runs it again. Two rules are stricter than bunshin on purpose: the
// slot check runs before anything does, and a row cut mid-run is `indeterminate` at once (bunshin
// derives it only after a 60 s lease and runs the callback before it checks its journal).
export const ledger = (deps: LedgerDeps) => {
  const { store, artifacts, clock } = deps;
  const runs = new Map<string, Promise<void>>();

  // Outcomes the store could not take (a full disk). They are answered from here and saved again
  // later; until then the op counts as running, so no update cuts it.
  const unsaved = new Map<string, Settlement>();

  // An op that got no exec slot ran nothing: it leaves no row, so the same op id may run later. The
  // requests that asked for it hear so from here.
  const refused = new Map<string, Outcome>();

  // Refused rows the store could not drop (a full disk): answered from here and dropped later. Until
  // then they too count as running, or an update would leave a row whose effect is unknown.
  const undropped = new Map<string, Outcome>();

  const forget = (rowId: string, outcome: Outcome): void => {
    let asked: readonly string[];
    try {
      asked = store.forget(rowId);
    } catch {
      undropped.set(rowId, outcome);
      clock.after(SAVE_AGAIN_MS, () => forget(rowId, outcome));
      return;
    }
    undropped.delete(rowId);
    for (const requestId of asked) {
      refused.set(requestId, outcome);
      clock.after(REFUSED_KEEP_MS, () => refused.delete(requestId));
    }
    deps.onSettled?.(rowId);
  };

  const settlementOf = async (work: Promise<unknown>): Promise<Settlement> => {
    try {
      const { body, artifact } = await resultBody(await work, artifacts, deps.machineId);
      return { state: "done", body, artifact };
    } catch (error) {
      if (error instanceof NoExecSlotError) throw error;
      return { state: "failed", error: wireErrorJson(failure(error)) };
    }
  };

  const save = (rowId: string, settlement: Settlement): void => {
    try {
      store.settle(rowId, settlement, clock.now());
    } catch {
      unsaved.set(rowId, settlement);
      clock.after(SAVE_AGAIN_MS, () => save(rowId, settlement));
      return;
    }
    unsaved.delete(rowId);
    deps.onSettled?.(rowId);
  };

  const start = (rowId: string, handler: Handler, args: unknown): void => {
    const run = settlementOf(Promise.resolve().then(() => handler(args))).then(
      (settlement) => {
        runs.delete(rowId);
        save(rowId, settlement);
      },
      (error: NoExecSlotError) => {
        runs.delete(rowId);
        forget(rowId, { state: "terminal", settled: { ok: false, error: failure(error) } });
      },
    );
    runs.set(rowId, run);
  };

  const settled = async (rowId: string, waitMs: number): Promise<void> => {
    const run = runs.get(rowId);
    if (run === undefined || waitMs <= 0) return;
    const timer = pause(clock, waitMs);
    await Promise.race([run, timer.done]);
    timer.cancel();
  };

  const claim = (request: InvokeRequest): Claim =>
    store.atomically((): Claim => {
      const { taskId, opSeq, opId, requestId } = request;
      const held = request.taskScoped ? store.slot(taskId, opSeq) : undefined;
      if (held !== undefined && held !== opId) {
        return {
          code: "ledger_mismatch",
          message: `task ${taskId} step ${opSeq} already holds op ${held}, not ${opId}`,
          data: { taskId, opSeq, held, opId },
        };
      }
      const named = store.requestRow(requestId);
      if (named !== undefined && store.op(named)?.opId !== opId) {
        return { code: "ledger_mismatch", message: "request id is already reserved" };
      }
      const key = rowKey(request);
      const known = store.op(key) !== undefined;
      if (!known) store.insertRunning(key, opId, request.op, request.effect, clock.now());
      if (request.taskScoped && held === undefined) store.reserveSlot(taskId, opSeq, opId);
      store.addRequest(requestId, key);
      return known ? "known" : "run";
    });

  const answer = (rowId: string): Outcome => {
    const none = undropped.get(rowId);
    if (none !== undefined) return none;
    const row = store.op(rowId);
    if (row === undefined) throw new Error(`op ${rowId} left the store while it was asked for`);
    const settlement = unsaved.get(rowId);
    return outcomeOf(settlement === undefined ? row : { ...row, ...settlement });
  };

  const purge = (): void => {
    try {
      for (const sha256 of store.purge(clock.now() - SETTLED_RETENTION_MS))
        artifacts.remove(sha256);
    } catch (error) {
      deps.tell?.(error);
    }
  };

  return {
    invoke: async (request: InvokeRequest, handler: Handler): Promise<Admission> => {
      purge();
      const claimed = claim(request);
      if (typeof claimed !== "string") return { ok: false, error: claimed };
      const key = rowKey(request);
      if (claimed === "run") start(key, handler, request.args);
      await settled(key, request.waitMs);
      return { ok: true, outcome: refused.get(request.requestId) ?? answer(key) };
    },
    result: async (requestId: string, waitMs: number): Promise<Outcome | undefined> => {
      purge();
      const key = store.requestRow(requestId);
      if (key !== undefined) await settled(key, waitMs);
      const none = refused.get(requestId);
      if (none !== undefined) return none;
      return key === undefined || store.op(key) === undefined ? undefined : answer(key);
    },
    /** Settles what an earlier worker left running, whose effect is unknown; names the rows. */
    recover: (): readonly string[] => store.markCut(clock.now()),
    running: (): number => runs.size + unsaved.size + undropped.size,
    purge,
  };
};

export type Ledger = ReturnType<typeof ledger>;
