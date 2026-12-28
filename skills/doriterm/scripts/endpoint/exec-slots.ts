import { hasCode } from "../src/errors.ts";
import { SLOT_WAIT_MS } from "../src/bunshin/wire.ts";
import type { Rpc } from "../src/rpc.ts";
import { pause, type Clock } from "./clock.ts";

const RETRY_MS = 50;

/** The op started nothing: its core had no exec slot free for SLOT_WAIT_MS. */
export class NoExecSlotError extends Error {
  constructor(cause: Error) {
    super(cause.message, { cause });
    this.name = "NoExecSlotError";
  }
}

/**
 * The core as one op uses it. An exec refused because the core is full ran nothing, so it is asked
 * again until a slot frees. Running out of time is a NoExecSlotError only when the op had sent
 * nothing else that could have changed the machine.
 */
export const waitingForSlots = (rpc: Rpc, clock: Clock): Rpc => {
  let sent = 0;
  return async (method, params) => {
    const until = clock.now() + SLOT_WAIT_MS;
    for (;;) {
      sent += 1;
      try {
        return await rpc(method, params);
      } catch (error) {
        if (!hasCode(error, "exec_slots_full")) throw error;
        sent -= 1;
        if (clock.now() >= until) throw sent === 0 ? new NoExecSlotError(error) : error;
      }
      await pause(clock, RETRY_MS).done;
    }
  };
};
