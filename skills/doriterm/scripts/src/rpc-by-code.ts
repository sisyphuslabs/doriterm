import { DoritermError, NEXT_STEP } from "./errors.ts";
import type { Rpc } from "./rpc.ts";

const CODE = /^[a-z][a-z_]{0,39}$/;

export const codeOf = (error: unknown): string =>
  error instanceof DoritermError && CODE.test(error.code) ? error.code : "failed";

/** `rpc` whose refusals say the method and the code, and nothing of the words the core sent with them. */
export const rpcByCode =
  (rpc: Rpc): Rpc =>
  async (method, params, signal) => {
    try {
      return await rpc(method, params, signal);
    } catch (error) {
      if (!(error instanceof DoritermError)) throw error;
      const { kind } = error;
      const code = codeOf(error);
      throw new DoritermError(code, `hc ${method} failed (${code})`, NEXT_STEP[kind], kind);
    }
  };
