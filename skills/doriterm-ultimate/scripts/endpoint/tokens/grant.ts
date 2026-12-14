import { catalogEntry } from "../../src/bunshin/catalog.ts";
import {
  DISRUPTIVE_GRANT,
  type CapabilityToken,
  type Constraint,
} from "../../src/bunshin/capability-token.ts";
import { assertNever } from "../../src/errors.ts";
import { canonicalizeJson } from "../../src/bunshin/jcs.ts";
import { isRaw } from "../../src/json.ts";
import { denials, type Denial } from "./denial.ts";

export type Call = {
  readonly op: string;
  readonly args: unknown;
  readonly taskId: string | undefined;
  readonly machineId: string;
  readonly now: number;
};

// hub-core op-disruption.ts: only an op that restarts the agent or the host needs the marker.
const disruptive = (op: string): boolean => {
  const disruption = catalogEntry(op)?.disruption;
  return disruption === "agent" || disruption === "host";
};

/** The identity, window and op checks, in the executor's order (`authorize_invocation`). */
export const grantDenial = (
  token: CapabilityToken,
  accountId: string,
  call: Call,
): Denial | undefined => {
  if (token.accountId !== accountId) return denials.account(token.accountId, accountId);
  if (token.machineId !== call.machineId) return denials.machine(token.machineId, call.machineId);
  if (token.taskId !== undefined && token.taskId !== call.taskId) return denials.task();
  if (call.now < token.notBefore) return denials.window("not_yet_valid");
  if (call.now >= token.expiry) return denials.window("expired");
  if (!token.allowedOps.includes(call.op)) return denials.op(call.op);
  if (disruptive(call.op) && !token.allowedOps.includes(DISRUPTIVE_GRANT)) {
    return denials.disruptive();
  }
  return undefined;
};

const sameJson = (left: unknown, right: unknown): boolean =>
  canonicalizeJson(left) === canonicalizeJson(right);

export const admits = (value: unknown, constraint: Constraint): boolean => {
  switch (constraint.kind) {
    case "any":
      return true;
    case "exact":
      return sameJson(value, constraint.value);
    case "oneOf":
      return constraint.values.some((candidate) => sameJson(value, candidate));
    case "prefix":
      return typeof value === "string" && value.startsWith(constraint.prefix);
    case "range":
      return typeof value === "number" && value >= constraint.min && value <= constraint.max;
    default:
      return assertNever(constraint);
  }
};

/** A constraint binds only an argument the call carries; the executor walks them sorted by name. */
export const constraintDenial = (token: CapabilityToken, args: unknown): Denial | undefined => {
  if (!isRaw(args)) return undefined;
  for (const arg of Object.keys(token.argConstraints).toSorted()) {
    const constraint = token.argConstraints[arg];
    if (constraint !== undefined && Object.hasOwn(args, arg) && !admits(args[arg], constraint)) {
      return denials.arg(arg);
    }
  }
  return undefined;
};
