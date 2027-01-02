import { type ApprovalCore, isConflict } from "@doriface/protocol";
import type { HcConnection } from "./connection.ts";

const where = (on: string | undefined) => (on === undefined ? {} : { on });

/**
 * The calls of an approval over one connection that only read, or write the claim: a version conflict on `doc.set` is an
 * answer, not an error. How the keys reach the terminal is the caller's.
 */
export const approvalCalls = (connection: HcConnection): Omit<ApprovalCore, "keys" | "send"> => ({
  terminal: (terminal) => connection.call("terminal.get", { terminal }),
  screen: async (terminal, history = 0) => (await connection.call("terminal.read", { terminal, lines: history })).text,
  doc: (name, on) => connection.call("doc.get", { name, ...where(on) }),
  setDoc: async (name, on, value, version) => {
    try {
      await connection.call("doc.set", { name, value, version, ...where(on) });
      return "ok";
    } catch (error) {
      if (isConflict(error)) return "conflict";
      throw error;
    }
  },
});
