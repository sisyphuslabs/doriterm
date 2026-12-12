import {
  SETTLED_RETENTION_MS,
  type InvokeRequest,
  type Outcome,
  type WireError,
} from "../src/bunshin/wire.ts";
import type { ArtifactStore } from "./artifacts.ts";
import { pause, type Clock } from "./clock.ts";
import { outcomeOf, wireErrorJson } from "./outcome.ts";
import { resultBody } from "./result-body.ts";
import type { Store } from "./store.ts";

export type Handler = (args: unknown) => Promise<unknown>;

export type LedgerDeps = {
  readonly store: Store;
  readonly artifacts: ArtifactStore;
  readonly clock: Clock;
  readonly machineId: string;
  /** Runs after every op settles, with its row, so the worker can tell when it went idle. */
  readonly onSettled?: (rowId: string) => void;
};

export type Admission =
  | { readonly ok: true; readonly outcome: Outcome }
  | { readonly ok: false; readonly error: WireError };

type Claim = "run" | "known" | WireError;

// bunshin's TerminalInvokeError, RestartInvokeError and policy errors carry an own string `code`,
// and a terminal failure that still has a frame (`stdin_activity_timeout`) an own `result`; both
// travel in `data` so the caller can rebuild an error with the same `.code` and `.result`.
const ownCode = (
  error: unknown,
): { readonly data?: { readonly code: string; readonly result?: unknown } } => {
  if (typeof error !== "object" || error === null || !Object.hasOwn(error, "code")) return {};
  const code: unknown = Reflect.get(error, "code");
  if (typeof code !== "string") return {};
  const result: unknown = Object.hasOwn(error, "result") ? Reflect.get(error, "result") : undefined;
  return { data: result === undefined ? { code } : { code, result } };
};

const rowKey = (request: InvokeRequest): string =>
  request.effect === "read" ? request.requestId : request.opId;

const failure = (error: unknown): WireError => ({
  code: "invocation_failed",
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

  const settle = async (rowId: string, work: Promise<unknown>): Promise<void> => {
    try {
      const { body, artifact } = await resultBody(await work, artifacts, deps.machineId);
      store.settle(rowId, { state: "done", body, artifact }, clock.now());
    } catch (error) {
      store.settle(rowId, { state: "failed", error: wireErrorJson(failure(error)) }, clock.now());
    }
  };

  const start = (rowId: string, handler: Handler, args: unknown): void => {
    const run = settle(
      rowId,
      Promise.resolve().then(() => handler(args)),
    ).finally(() => {
      runs.delete(rowId);
      deps.onSettled?.(rowId);
    });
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
    const row = store.op(rowId);
    if (row === undefined) throw new Error(`op ${rowId} left the store while it was asked for`);
    return outcomeOf(row);
  };

  const purge = (): void => {
    for (const sha256 of store.purge(clock.now() - SETTLED_RETENTION_MS)) artifacts.remove(sha256);
  };

  return {
    invoke: async (request: InvokeRequest, handler: Handler): Promise<Admission> => {
      purge();
      const claimed = claim(request);
      if (typeof claimed !== "string") return { ok: false, error: claimed };
      const key = rowKey(request);
      if (claimed === "run") start(key, handler, request.args);
      await settled(key, request.waitMs);
      return { ok: true, outcome: answer(key) };
    },
    result: async (requestId: string, waitMs: number): Promise<Outcome | undefined> => {
      purge();
      const key = store.requestRow(requestId);
      if (key === undefined) return undefined;
      await settled(key, waitMs);
      return store.op(key) === undefined ? undefined : answer(key);
    },
    recover: (): number => store.markCut(clock.now()),
    running: (): number => runs.size,
    purge,
  };
};

export type Ledger = ReturnType<typeof ledger>;
