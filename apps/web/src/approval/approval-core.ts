import { approvalCalls, type HcConnection } from "@doriface/client";
import type { ApprovalCore } from "@doriface/protocol";
import { pasteLine, pressKeys } from "./press-keys.ts";

/** The approval's hc calls over this client's connection. */
export const approvalCore = (connection: HcConnection): ApprovalCore => ({
  ...approvalCalls(connection),
  keys: (address, keys) => pressKeys(connection, address, keys),
  send: (address, text) => pasteLine(connection, address, text),
});
