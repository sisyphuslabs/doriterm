import { DoritermError, hasCode } from "../errors.ts";
import { rawOf, text } from "../json.ts";
import { effectOf } from "./catalog.ts";
import { resolveEnvelope, wireFailure } from "./durable-result.ts";
import { lostAfterSending, type EndpointTransport } from "./endpoint-transport.ts";
import { HubTransportError, InvokeDeadlineError } from "./errors.ts";
import { invokeBudgetMs } from "./invoke-deadline.ts";
import { untilAborted } from "./remote.ts";
import { pauseFor, type Schedule } from "../schedule.ts";
import {
  requestIdFor,
  SLOT_WAIT_MS,
  WIRE_VERSION,
  type EndpointReply,
  type Settled,
  type WireError,
} from "./wire.ts";

export type SentRequest = {
  readonly requestId: string;
  readonly machineId: string;
  readonly op: string;
  readonly opId: string;
};

export type ExecutorDeps = {
  readonly transport: EndpointTransport;
  readonly machineId: string;
  readonly now: () => number;
  readonly schedule: Schedule;
  readonly signal?: AbortSignal | undefined;
  readonly capabilityToken?: string | undefined;
  readonly onRequest?: ((sent: SentRequest) => void) | undefined;
  /** Where a throwing onRequest listener's error goes. */
  readonly report: (error: unknown) => void;
};

export type ExecutorCall = {
  readonly op: string;
  readonly args: unknown;
  readonly taskId: string;
  readonly opSeq: number;
  readonly opId: string;
  readonly taskScoped: boolean;
};

const notify = (deps: ExecutorDeps, sent: SentRequest): void => {
  try {
    deps.onRequest?.(sent);
  } catch (error) {
    deps.report(error);
  }
};

// A request that waits on the machine holds one of its core's exec slots, and the op may need one
// itself. So only the first request waits, and not for long; then the caller pauses here and looks.
const HOLD_MS = 1_000;
const FIRST_PAUSE_MS = 100;
const LAST_PAUSE_MS = 2_000;
const PAUSE_SHARE = 10;
// hc ends any exec after 600 s, so a core that is full for longer than that is not coming back.
const FULL_MAX_MS = 600_000;

const own = (error: Error, key: string, value: unknown): void => {
  Object.defineProperty(error, key, { value, enumerable: true, writable: false });
};

/** The op's error rebuilt with its own name, message, code and frame, as the caller side throws it. */
const opFailure = (failure: WireError): Error => {
  const error = new Error(failure.message);
  if (failure.name !== undefined) error.name = failure.name;
  const data = rawOf(failure.data);
  if (text(data, "code") === undefined) return error;
  for (const key of ["code", "kind", "hint", "result"]) {
    if (data[key] !== undefined) own(error, key, data[key]);
  }
  return error;
};

const settle = async (
  transport: EndpointTransport,
  settled: Settled,
  requestId: string,
): Promise<unknown> => {
  if (settled.ok) return resolveEnvelope(transport, settled.result, requestId);
  const { error } = settled;
  if (error.code === "invocation_failed") throw opFailure(error);
  throw wireFailure(error, requestId);
};

const run = async (deps: ExecutorDeps, call: ExecutorCall, requestId: string) => {
  const startedAt = deps.now();
  const deadlineAt = startedAt + invokeBudgetMs(call.op, call.args);
  const left = (): number => Math.max(0, deadlineAt - deps.now());
  const pause = (): Promise<void> => {
    const share = (deps.now() - startedAt) / PAUSE_SHARE;
    const ms = Math.min(Math.max(share, FIRST_PAUSE_MS), LAST_PAUSE_MS, left());
    return pauseFor(deps.schedule, ms, deps.signal);
  };
  notify(deps, { requestId, machineId: deps.machineId, op: call.op, opId: call.opId });
  const effect = effectOf(call.op);
  // A request a full core turned away reached nobody, so it is asked again until `giveUpAt`.
  const whileFull = async (
    giveUpAt: number,
    ...asked: Parameters<EndpointTransport>
  ): Promise<EndpointReply> => {
    for (;;) {
      try {
        return await deps.transport(...asked);
      } catch (error) {
        if (!hasCode(error, "exec_slots_full") || deps.now() >= giveUpAt) throw error;
      }
      await pause();
    }
  };
  // The machine has the call by now: what stops a question about a mutation leaves open whether it ran.
  const later: EndpointTransport = (...asked) =>
    whileFull(Math.min(deadlineAt, deps.now() + FULL_MAX_MS), ...asked).catch((error: unknown) => {
      if (effect === "read" || !(error instanceof DoritermError)) throw error;
      throw lostAfterSending(error, requestId);
    });
  let reply = await whileFull(
    startedAt + SLOT_WAIT_MS,
    {
      kind: "invoke",
      wire: WIRE_VERSION,
      requestId,
      op: call.op,
      ...(call.args === undefined ? {} : { args: call.args }),
      taskId: call.taskId,
      opSeq: call.opSeq,
      opId: call.opId,
      effect,
      taskScoped: call.taskScoped,
      ...(deps.capabilityToken === undefined ? {} : { capabilityToken: deps.capabilityToken }),
      waitMs: Math.min(HOLD_MS, left()),
    },
    deps.signal,
  );
  for (;;) {
    if (!reply.ok) throw wireFailure(reply.error, requestId);
    if (reply.kind !== "invoke" && reply.kind !== "result") {
      throw new HubTransportError(
        "result_failed",
        "the machine answered with another reply",
        requestId,
      );
    }
    if (reply.outcome.state === "terminal") return settle(later, reply.outcome.settled, requestId);
    if (deps.signal?.aborted === true) return undefined;
    if (left() <= 0) {
      throw new InvokeDeadlineError(`${call.op} did not settle before its deadline`, requestId);
    }
    await pause();
    reply = await later({ kind: "result", wire: WIRE_VERSION, requestId, waitMs: 0 });
  }
};

/** One op on the machine's executor: sent once, then asked again until it settles or the deadline. */
export const invokeOnExecutor = (deps: ExecutorDeps, call: ExecutorCall): Promise<unknown> =>
  untilAborted(deps.signal, run(deps, call, requestIdFor(deps.machineId, Bun.randomUUIDv7())));
