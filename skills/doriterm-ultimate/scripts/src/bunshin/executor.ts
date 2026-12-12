import { onCallerSide } from "./capability-scope.ts";
import type { EndpointTransport, TransportFactory } from "./endpoint-transport.ts";
import { CapabilityUnavailableError } from "./errors.ts";
import {
  invokeOnExecutor,
  type ExecutorCall,
  type ExecutorDeps,
  type SentRequest,
} from "./executor-invoke.ts";
import { computeWireOpId, normalizeOperationArgs } from "./op-id.ts";
import type { Remote } from "./remote.ts";

export type ExecutorMode = "auto" | "off";

export type ExecutorOptions = {
  readonly mode: ExecutorMode;
  readonly factory: TransportFactory;
  readonly now: () => number;
  readonly onRequest?: ((sent: SentRequest) => void) | undefined;
  readonly report?: ((error: unknown) => void) | undefined;
};

/** The install found no Bun 1.4 or newer: the one failure that moves a machine to the caller side. */
export const isNoBun = (error: unknown): boolean =>
  error instanceof CapabilityUnavailableError && error.capability === "executor";

/** One client's executors: a transport per machine, the machines found without Bun, and the ad hoc
 *  wire counter bunshin keeps per connection (client.ts:124-128, 266-274). */
export const executorFleet = (options: ExecutorOptions) => {
  const transports = new Map<string, EndpointTransport>();
  const withoutBun = new Set<string>();
  const connectionTaskId = `adhoc:${crypto.randomUUID()}`;
  let nextWireSeq = 0;

  const transportFor = (remote: Remote, machineId: string): EndpointTransport => {
    const known = transports.get(machineId);
    if (known !== undefined) return known;
    const made = options.factory(remote, machineId);
    transports.set(machineId, made);
    return made;
  };

  const deps = (remote: Remote, machineId: string): ExecutorDeps => ({
    transport: transportFor(remote, machineId),
    machineId,
    now: options.now,
    signal: remote.signal,
    capabilityToken: remote.capabilityToken,
    onRequest: options.onRequest,
    report: options.report,
  });

  const call = (
    machineId: string,
    op: string,
    args: unknown,
    task: { readonly taskId: string; readonly opSeq: number } | undefined,
  ): ExecutorCall => {
    const taskId = task?.taskId ?? connectionTaskId;
    const opSeq = task?.opSeq ?? nextWireSeq++;
    const wireArgs = normalizeOperationArgs(args);
    return {
      op,
      args: wireArgs,
      taskId,
      opSeq,
      opId: computeWireOpId(machineId, taskId, opSeq, op, wireArgs),
      taskScoped: task !== undefined,
    };
  };

  return {
    serves: (machineId: string): boolean => options.mode === "auto" && !withoutBun.has(machineId),
    markWithoutBun: (machineId: string): void => {
      withoutBun.add(machineId);
    },
    transportFor,
    invoke: (
      remote: Remote,
      machineId: string,
      op: string,
      args: unknown,
      task?: { readonly taskId: string; readonly opSeq: number },
    ): Promise<unknown> =>
      invokeOnExecutor(deps(remote, machineId), call(machineId, op, args, task)),
  };
};

export type Executor = ReturnType<typeof executorFleet>;

/**
 * Work that needs the executor, or the caller side where the machine has none or lacks Bun. A
 * token-scoped machine never takes the caller side: only the executor enforces its token.
 */
export const executorFirst = async <T>(
  executor: Executor,
  remote: Remote,
  machineId: string,
  operation: string,
  onExecutor: () => Promise<T>,
  callerSide: () => Promise<T>,
): Promise<T> => {
  const fallback = (): Promise<T> => onCallerSide(remote, operation, callerSide);
  if (!executor.serves(machineId)) return fallback();
  try {
    return await onExecutor();
  } catch (error) {
    if (!isNoBun(error)) throw error;
    executor.markWithoutBun(machineId);
    return fallback();
  }
};

/** An unbound machine's call: on its executor when it has one, else on the caller side. */
export const routed = <T>(
  executor: Executor,
  remote: Remote,
  machineId: string,
  wire: { readonly op: string; readonly args: unknown; readonly parse: (value: unknown) => T },
  callerSide: () => Promise<T>,
): Promise<T> =>
  executorFirst(
    executor,
    remote,
    machineId,
    wire.op,
    async () => wire.parse(await executor.invoke(remote, machineId, wire.op, wire.args)),
    callerSide,
  );
