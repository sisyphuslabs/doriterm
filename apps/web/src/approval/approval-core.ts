import type { HcConnection } from "@doriface/client";
import { type ApprovalCore, isConflict } from "@doriface/protocol";
import { pasteLine, pressKeys } from "./press-keys.ts";

/** The approval's hc calls over this client's connection; a version conflict on `doc.set` is an answer, not an error. */
const where = (on: string | undefined) => (on === undefined ? {} : { on });

export function approvalCore(connection: HcConnection): ApprovalCore {
  return {
    terminal: (address) => connection.call("terminal.get", { terminal: address }),
    screen: async (address, history = 0) =>
      (await connection.call("terminal.read", { terminal: address, lines: history })).text,
    keys: (address, keys) => pressKeys(connection, address, keys),
    send: (address, text) => pasteLine(connection, address, text),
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
  };
}
