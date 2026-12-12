import { createHash } from "node:crypto";
import { canonicalizeJson } from "./jcs.ts";

/** The plain JSON value the wire carries for `args`; `undefined` when there is nothing to carry. */
export const normalizeOperationArgs = (args: unknown): unknown => {
  if (args === undefined) return undefined;
  const encoded: string | undefined = JSON.stringify(args);
  return encoded === undefined ? undefined : JSON.parse(encoded);
};

/**
 * bunshin's replay-stable identity of one operation (packages/hub-core/src/mesh/op-id.ts). The
 * tuple keeps field boundaries unambiguous, and missing args hash as their own marker.
 */
export const computeOpId = (taskId: string, opSeq: number, op: string, args: unknown): string => {
  const normalized = normalizeOperationArgs(args);
  return createHash("sha256")
    .update(
      canonicalizeJson([
        taskId,
        opSeq,
        op,
        normalized === undefined ? { kind: "absent" } : { kind: "present", value: normalized },
      ]),
    )
    .digest("hex");
};

/**
 * The identity of a call sent to a machine. The machine is part of it: a task's wire counter starts
 * at zero on every machine, so the same call to two machines must not share one ledger row.
 */
export const computeWireOpId = (
  machineId: string,
  taskId: string,
  opSeq: number,
  op: string,
  args: unknown,
): string => computeOpId(taskId, opSeq, op, { machineId, args: normalizeOperationArgs(args) });
