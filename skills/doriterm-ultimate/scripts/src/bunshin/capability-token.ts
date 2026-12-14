import { assertNever } from "../errors.ts";
import { isRaw, parseJson, type Raw } from "../json.ts";
import { canonicalizeJson } from "./jcs.ts";

// bunshin's capability token (packages/protocol/src/capability.ts at ef8b2205, CapabilityTokenSchema
// and ConstraintSchema), the string a mint answers (hub-core mesh/capability-mint.ts) and the bytes
// its signature covers (hub-core mesh/capability-token.ts, crates/bunshin-client capability_token.rs).

export type Constraint =
  | { readonly kind: "any" }
  | { readonly kind: "exact"; readonly value: unknown }
  | { readonly kind: "prefix"; readonly prefix: string }
  | { readonly kind: "oneOf"; readonly values: readonly unknown[] }
  | { readonly kind: "range"; readonly min: number; readonly max: number };

export type CapabilityToken = {
  readonly ver: 1;
  readonly issuer: string;
  readonly accountId: string;
  readonly machineId: string;
  readonly taskId?: string;
  readonly allowedOps: readonly string[];
  readonly pathJail: string;
  readonly argConstraints: Readonly<Record<string, Constraint>>;
  readonly notBefore: number;
  readonly expiry: number;
  readonly nonce: string;
  readonly sig: string;
};

export type UnsignedCapabilityToken = Omit<CapabilityToken, "sig">;

/** The signed permission marker: listed beside an op, it admits an op that restarts the agent or host. */
export const DISRUPTIVE_GRANT = "disruptive";

export type ParsedToken =
  | { readonly ok: true; readonly token: CapabilityToken }
  | { readonly ok: false; readonly reason: string };

class Malformed extends Error {}

const TOKEN_FIELDS = new Set([
  "ver",
  "issuer",
  "accountId",
  "machineId",
  "taskId",
  "allowedOps",
  "pathJail",
  "argConstraints",
  "notBefore",
  "expiry",
  "nonce",
  "sig",
]);

const CONSTRAINT_FIELDS: Readonly<Record<Constraint["kind"], readonly string[]>> = {
  any: ["kind"],
  exact: ["kind", "value"],
  prefix: ["kind", "prefix"],
  oneOf: ["kind", "values"],
  range: ["kind", "min", "max"],
};

const onlyFields = (raw: Raw, allowed: ReadonlySet<string>, where: string): void => {
  const extra = Object.keys(raw).find((key) => !allowed.has(key));
  if (extra !== undefined) throw new Malformed(`unknown field \`${extra}\` in ${where}`);
};

const nonEmpty = (raw: Raw, key: string): string => {
  const value = raw[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Malformed(`\`${key}\` must be a non-empty string`);
  }
  return value;
};

const millis = (raw: Raw, key: string): number => {
  const value = raw[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Malformed(`\`${key}\` must be a non-negative safe integer`);
  }
  return value;
};

const kindOf = (value: unknown): Constraint["kind"] | undefined =>
  value === "any" ||
  value === "exact" ||
  value === "prefix" ||
  value === "oneOf" ||
  value === "range"
    ? value
    : undefined;

/** One constraint as ConstraintSchema admits it (no extra field), or undefined. */
export const readConstraint = (value: unknown): Constraint | undefined => {
  if (!isRaw(value)) return undefined;
  const kind = kindOf(value["kind"]);
  if (kind === undefined) return undefined;
  if (Object.keys(value).some((key) => !CONSTRAINT_FIELDS[kind].includes(key))) return undefined;
  switch (kind) {
    case "any":
      return { kind };
    case "exact":
      return Object.hasOwn(value, "value") ? { kind, value: value["value"] } : undefined;
    case "prefix": {
      const prefix = value["prefix"];
      return typeof prefix === "string" && prefix.length > 0 ? { kind, prefix } : undefined;
    }
    case "oneOf": {
      const values: unknown = value["values"];
      return Array.isArray(values) && values.length > 0 ? { kind, values: [...values] } : undefined;
    }
    case "range": {
      const min = value["min"];
      const max = value["max"];
      return typeof min === "number" && typeof max === "number" ? { kind, min, max } : undefined;
    }
    default:
      return assertNever(kind);
  }
};

const parseConstraints = (value: unknown): Readonly<Record<string, Constraint>> => {
  if (!isRaw(value)) throw new Malformed("`argConstraints` must be an object");
  const constraints: Record<string, Constraint> = {};
  for (const [arg, raw] of Object.entries(value)) {
    const constraint = readConstraint(raw);
    if (arg.length === 0 || constraint === undefined) {
      throw new Malformed(`argConstraints[${JSON.stringify(arg)}] is not a valid constraint`);
    }
    constraints[arg] = constraint;
  }
  return constraints;
};

const parseOps = (value: unknown): readonly string[] => {
  if (!Array.isArray(value)) throw new Malformed("`allowedOps` must be an array");
  return value.map((op: unknown) => {
    if (typeof op !== "string" || op.length === 0) {
      throw new Malformed("`allowedOps` must hold non-empty strings");
    }
    return op;
  });
};

const tokenOf = (raw: Raw): CapabilityToken => {
  onlyFields(raw, TOKEN_FIELDS, "the token");
  if (raw["ver"] !== 1) throw new Malformed("`ver` must be 1");
  const taskId = raw["taskId"] === undefined ? undefined : nonEmpty(raw, "taskId");
  return {
    ver: 1,
    issuer: nonEmpty(raw, "issuer"),
    accountId: nonEmpty(raw, "accountId"),
    machineId: nonEmpty(raw, "machineId"),
    ...(taskId === undefined ? {} : { taskId }),
    allowedOps: parseOps(raw["allowedOps"]),
    pathJail: nonEmpty(raw, "pathJail"),
    argConstraints: parseConstraints(raw["argConstraints"]),
    notBefore: millis(raw, "notBefore"),
    expiry: millis(raw, "expiry"),
    nonce: nonEmpty(raw, "nonce"),
    sig: nonEmpty(raw, "sig"),
  };
};

/**
 * The string `withToken(token)` takes, read strictly: a field the schema lacks is malformed too, so
 * the body the signature covers is always exactly the typed token without `sig`.
 */
export const parseCapabilityToken = (serialized: string): ParsedToken => {
  const parsed = parseJson(serialized);
  if (!isRaw(parsed)) return { ok: false, reason: "token must be a JSON object" };
  try {
    return { ok: true, token: tokenOf(parsed) };
  } catch (error) {
    if (error instanceof Malformed) return { ok: false, reason: error.message };
    throw error;
  }
};

export const unsignedOf = (token: UnsignedCapabilityToken): UnsignedCapabilityToken => {
  const base = {
    ver: token.ver,
    issuer: token.issuer,
    accountId: token.accountId,
    machineId: token.machineId,
    allowedOps: token.allowedOps,
    pathJail: token.pathJail,
    argConstraints: token.argConstraints,
    notBefore: token.notBefore,
    expiry: token.expiry,
    nonce: token.nonce,
  };
  return token.taskId === undefined ? base : { ...base, taskId: token.taskId };
};

/** The UTF-8 of this string is what the Ed25519 signature covers. */
export const canonicalBody = (token: UnsignedCapabilityToken): string =>
  canonicalizeJson(unsignedOf(token));

/** The field order a bunshin mint answers with (`JSON.stringify({ ...unsigned, sig })`). */
export const serializeCapabilityToken = (token: CapabilityToken): string =>
  JSON.stringify({
    ver: token.ver,
    issuer: token.issuer,
    accountId: token.accountId,
    machineId: token.machineId,
    ...(token.taskId === undefined ? {} : { taskId: token.taskId }),
    allowedOps: token.allowedOps,
    pathJail: token.pathJail,
    argConstraints: token.argConstraints,
    notBefore: token.notBefore,
    expiry: token.expiry,
    nonce: token.nonce,
    sig: token.sig,
  });
