import { kindFor, NEXT_STEP } from "../dialect/kinds.ts";
import type {
  CapabilityTokenMintInput,
  CapabilityTokenMintResult,
} from "./capability-token-mint.ts";
import {
  CapabilityUnavailableError,
  direct,
  MachineNotFoundError,
  BunshinError,
} from "./errors.ts";
import { isNoBun, type Executor } from "./executor.ts";
import type { Remote } from "./remote.ts";
import { WIRE_VERSION, type EndpointReply } from "./wire.ts";

// bunshin's capability-mint.ts: every way a mint fails is this class, with the status the hub
// would answer and the hub's error code.
export class CapabilityTokenMintError extends BunshinError {
  readonly status: number;

  constructor(status: number, code: string, message: string, options?: ErrorOptions) {
    const kind = kindFor(code, {});
    super(kind, code, `capability token mint failed [${code}]: ${message}`, {
      hint: NEXT_STEP[kind],
      cause: options?.cause,
    });
    this.name = "CapabilityTokenMintError";
    this.status = status;
  }
}

// hub-core capability-mint-service.ts: a bad input is a 400, a machine the account lacks a 404;
// a request the owner did not make is what the hub answers 401 to.
const STATUS: Readonly<Record<string, number>> = { invalid_request: 400, capability_denied: 401 };

export type MintSeat = { readonly id: string; readonly alias: string; readonly remote: Remote };

const noExecutor = (alias: string): CapabilityUnavailableError =>
  direct(
    new CapabilityUnavailableError(
      "mintCapabilityToken",
      `tokens are minted and enforced by the executor, which ${alias} does not run (it needs Bun 1.4 or newer)`,
    ),
  );

const send = async (executor: Executor, seat: MintSeat, input: unknown): Promise<EndpointReply> => {
  try {
    return await executor.transportFor(
      seat.remote,
      seat.id,
    )({
      kind: "token.mint",
      wire: WIRE_VERSION,
      input,
    });
  } catch (error) {
    if (isNoBun(error)) {
      executor.markWithoutBun(seat.id);
      throw noExecutor(seat.alias);
    }
    if (!(error instanceof Error)) throw error;
    throw new CapabilityTokenMintError(0, "network_error", error.message, { cause: error });
  }
};

export const mintCapabilityToken = async (
  executor: Executor,
  seatOf: (machineId: string) => Promise<MintSeat>,
  input: CapabilityTokenMintInput,
): Promise<CapabilityTokenMintResult> => {
  const seat = await seatOf(input.machineId).catch((error: unknown) => {
    if (!(error instanceof MachineNotFoundError)) throw error;
    throw new CapabilityTokenMintError(
      404,
      "machine_not_found",
      "machine is not enrolled for this account",
    );
  });
  if (!executor.serves(seat.id)) throw noExecutor(seat.alias);
  const reply = await send(executor, seat, input);
  if (!reply.ok) {
    const { code, message } = reply.error;
    throw new CapabilityTokenMintError(STATUS[code] ?? 500, code, message);
  }
  if (reply.kind !== "token.mint") {
    throw new CapabilityTokenMintError(
      200,
      "invalid_response",
      "response body is not a mint result",
    );
  }
  return { token: reply.token, expiry: reply.expiry };
};
