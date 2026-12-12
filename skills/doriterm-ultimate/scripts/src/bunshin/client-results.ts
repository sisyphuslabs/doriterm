import {
  askResult,
  envelopeMachine,
  isDurableEnvelope,
  resolveEnvelope,
  type DurableResultStatus,
} from "./durable-result.ts";
import {
  CapabilityUnavailableError,
  direct,
  DurableResultEnvelopeError,
  HubTransportError,
} from "./errors.ts";
import { isNoBun, type Executor } from "./executor.ts";
import type { Remote } from "./remote.ts";
import { machineOfRequest } from "./wire.ts";

export type ResultSeat = { readonly alias: string; readonly remote: Remote };

const notFound = (requestId: string): HubTransportError =>
  new HubTransportError("result_not_found", "durable result is unknown or expired", requestId);

/** resultOf and envelope resolution: both ask the executor of the machine a result names. */
export const durableResults = (
  executor: Executor,
  seatOf: (machineId: string) => Promise<ResultSeat | undefined>,
) => {
  const transportOf = async (machineId: string, requestId: string) => {
    const seat = await seatOf(machineId);
    if (seat === undefined) throw notFound(requestId);
    if (!executor.serves(machineId)) {
      throw direct(
        new CapabilityUnavailableError(
          "durable.result",
          `results live on the executor, which ${seat.alias} does not run (it needs Bun 1.4 or newer)`,
        ),
      );
    }
    return executor.transportFor(seat.remote, machineId);
  };

  const withBun = async <T>(machineId: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (isNoBun(error)) executor.markWithoutBun(machineId);
      throw error;
    }
  };

  return {
    resultOf: async (requestId: string): Promise<DurableResultStatus> => {
      const machineId = machineOfRequest(requestId);
      if (machineId === undefined) throw notFound(requestId);
      const transport = await transportOf(machineId, requestId);
      return withBun(machineId, () => askResult(transport, requestId));
    },
    /** The value a durable envelope stands for, read from the machine that holds it. */
    resolveDurableResult: async (result: unknown): Promise<unknown> => {
      if (!isDurableEnvelope(result)) return result;
      const machineId = envelopeMachine(result);
      if (machineId === undefined) {
        throw new DurableResultEnvelopeError("bodyArtifact must be a valid artifact reference");
      }
      const transport = await transportOf(machineId, "");
      return withBun(machineId, () => resolveEnvelope(transport, result));
    },
  };
};
