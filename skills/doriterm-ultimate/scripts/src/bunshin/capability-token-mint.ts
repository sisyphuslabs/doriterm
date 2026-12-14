import { BunshinError } from "./errors.ts";
import { isRaw, type Raw } from "../json.ts";
import { catalogEntry } from "./catalog.ts";
import {
  DISRUPTIVE_GRANT,
  readConstraint,
  type Constraint,
  type UnsignedCapabilityToken,
} from "./capability-token.ts";

// bunshin's mint input and result (packages/machine-sdk/src/types.ts) and the hub's checks, defaults
// and bounds (packages/hub-core/src/mesh/capability-mint.ts at ef8b2205), messages included.

export const DEFAULT_CAPABILITY_TTL_MS = 3_600_000;
export const MAX_CAPABILITY_TTL_MS = 86_400_000;
export const DEFAULT_CAPABILITY_NOT_BEFORE_SKEW_MS = 30_000;

export type CapabilityTokenMintInput = {
  readonly machineId: string;
  readonly allowedOps: readonly string[];
  readonly pathJail: string;
  readonly argConstraints?: Readonly<Record<string, Constraint>>;
  readonly taskId?: string;
  readonly ttlMs?: number;
  readonly notBefore?: number;
};

export type CapabilityTokenMintResult = {
  readonly token: string;
  readonly expiry: number;
};

/** A mint input with the hub's defaults filled in. */
export type CapabilityMintRequest = {
  readonly machineId: string;
  readonly allowedOps: readonly string[];
  readonly pathJail: string;
  readonly argConstraints: Readonly<Record<string, Constraint>>;
  readonly taskId?: string;
  readonly ttlMs: number;
  readonly notBefore?: number;
};

export class CapabilityMintRequestError extends BunshinError {
  readonly field: string;

  constructor(field: string, message: string) {
    super("usage", "capability_mint_request", message, {
      hint: `fix ${field} in the mint input; references/bunshin.md describes each field`,
    });
    this.name = "CapabilityMintRequestError";
    this.field = field;
  }
}

const required = (record: Raw, field: string): string => {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new CapabilityMintRequestError(field, `${field} must be a non-empty string`);
  }
  return value;
};

const optionalText = (record: Raw, field: string): string | undefined => {
  const value = record[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0) {
    throw new CapabilityMintRequestError(
      field,
      `${field} must be a non-empty string when provided`,
    );
  }
  return value;
};

const optionalMillis = (record: Raw, field: string): number | undefined => {
  const value = record[field];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new CapabilityMintRequestError(
      field,
      `${field} must be a non-negative safe integer when provided`,
    );
  }
  return value;
};

const ops = (record: Raw): readonly string[] => {
  const value: unknown = record["allowedOps"];
  if (
    !Array.isArray(value) ||
    value.some((entry: unknown) => typeof entry !== "string" || entry.length === 0)
  ) {
    throw new CapabilityMintRequestError(
      "allowedOps",
      "allowedOps must be an array of non-empty strings",
    );
  }
  return value.filter((entry: unknown) => typeof entry === "string");
};

const absoluteJail = (record: Raw): string => {
  const pathJail = required(record, "pathJail");
  if (!pathJail.startsWith("/")) {
    throw new CapabilityMintRequestError("pathJail", "pathJail must be an absolute path");
  }
  return pathJail;
};

const ttl = (value: unknown): number => {
  if (value === undefined) return DEFAULT_CAPABILITY_TTL_MS;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_CAPABILITY_TTL_MS
  ) {
    throw new CapabilityMintRequestError(
      "ttlMs",
      `ttlMs must be an integer between 1 and ${MAX_CAPABILITY_TTL_MS}`,
    );
  }
  return value;
};

const constraints = (value: unknown): Readonly<Record<string, Constraint>> => {
  if (value === undefined) return {};
  if (!isRaw(value)) {
    throw new CapabilityMintRequestError("body", "request body must be a JSON object");
  }
  const parsed: Record<string, Constraint> = {};
  for (const [field, raw] of Object.entries(value)) {
    const constraint = readConstraint(raw);
    if (
      field.length === 0 ||
      constraint === undefined ||
      (constraint.kind === "range" && constraint.min > constraint.max)
    ) {
      throw new CapabilityMintRequestError(
        "argConstraints",
        `argConstraints[${JSON.stringify(field)}] must be a valid D5 constraint`,
      );
    }
    parsed[field] = constraint;
  }
  return parsed;
};

/** The hub reads `taskId` and `notBefore` before the other fields, so their errors come first. */
export const parseMintInput = (value: unknown): CapabilityMintRequest => {
  if (!isRaw(value)) {
    throw new CapabilityMintRequestError("body", "request body must be a JSON object");
  }
  const taskId = optionalText(value, "taskId");
  const notBefore = optionalMillis(value, "notBefore");
  return {
    machineId: required(value, "machineId"),
    allowedOps: ops(value),
    pathJail: absoluteJail(value),
    argConstraints: constraints(value["argConstraints"]),
    ...(taskId === undefined ? {} : { taskId }),
    ttlMs: ttl(value["ttlMs"]),
    ...(notBefore === undefined ? {} : { notBefore }),
  };
};

export type GrantAuthority = {
  readonly issuer: string;
  readonly accountId: string;
  readonly machineId: string;
  readonly now: number;
  readonly nonce: string;
};

/**
 * The body a mint signs. An op the catalog lacks is refused; the hub also admits sidecar ops a
 * device advertises, which herdr-bunshin has none of.
 */
export const grantBody = (
  request: CapabilityMintRequest,
  authority: GrantAuthority,
): UnsignedCapabilityToken => {
  if (request.machineId !== authority.machineId) {
    throw new CapabilityMintRequestError("machineId", "machine is not enrolled for this account");
  }
  for (const op of request.allowedOps) {
    if (op !== DISRUPTIVE_GRANT && catalogEntry(op) === undefined) {
      throw new CapabilityMintRequestError(
        "allowedOps",
        `allowedOps contains unsupported operation ${JSON.stringify(op)}`,
      );
    }
  }
  const expiry = authority.now + request.ttlMs;
  const notBefore =
    request.notBefore ?? Math.max(0, authority.now - DEFAULT_CAPABILITY_NOT_BEFORE_SKEW_MS);
  if (!Number.isSafeInteger(expiry)) {
    throw new CapabilityMintRequestError("ttlMs", "ttlMs produces an unsafe expiry");
  }
  if (notBefore >= expiry) {
    throw new CapabilityMintRequestError("notBefore", "notBefore must be earlier than expiry");
  }
  return {
    ver: 1,
    issuer: authority.issuer,
    accountId: authority.accountId,
    machineId: request.machineId,
    ...(request.taskId === undefined ? {} : { taskId: request.taskId }),
    allowedOps: request.allowedOps,
    pathJail: request.pathJail,
    argConstraints: request.argConstraints,
    notBefore,
    expiry,
    nonce: authority.nonce,
  };
};
