import {
  CALL_WAIT_MAX_MS,
  machineOfRequest,
  WIRE_VERSION,
  type EndpointRequest,
  type OpEffect,
  type WireError,
} from "../src/bunshin/wire.ts";
import { isRaw, text, type Raw } from "../src/json.ts";
import { SHA256 } from "./artifacts.ts";

const OP_ID = /^[0-9a-f]{64}$/;

class Malformed extends Error {}

const malformed = (message: string): WireError => ({
  code: "malformed_request",
  message: `malformed request: ${message}`,
});

const field = (raw: Raw, key: string): string => {
  const value = text(raw, key);
  if (value === undefined || value === "")
    throw new Malformed(`'${key}' must be a nonempty string`);
  return value;
};

const whole = (raw: Raw, key: string): number => {
  const value = raw[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Malformed(`'${key}' must be a non-negative integer`);
  }
  return value;
};

const waitOf = (raw: Raw): number => {
  const value = raw["waitMs"];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Malformed("'waitMs' must be a non-negative number");
  }
  return Math.min(value, CALL_WAIT_MAX_MS);
};

const requestIdOf = (raw: Raw): string => {
  const requestId = field(raw, "requestId");
  if (machineOfRequest(requestId) === undefined) {
    throw new Malformed("'requestId' must read hb1.<machine>.<uuid>");
  }
  return requestId;
};

const matching = (raw: Raw, key: string, pattern: RegExp): string => {
  const value = field(raw, key);
  if (!pattern.test(value)) throw new Malformed(`'${key}' must be a lowercase sha256 hex digest`);
  return value;
};

const effectOf = (raw: Raw): OpEffect => {
  const effect = raw["effect"];
  if (effect === "read" || effect === "mutate") return effect;
  throw new Malformed("'effect' must be read or mutate");
};

const flagOf = (raw: Raw, key: string): boolean => {
  const value = raw[key];
  if (typeof value !== "boolean") throw new Malformed(`'${key}' must be a boolean`);
  return value;
};

const tokenOf = (raw: Raw): { readonly capabilityToken?: string } => {
  if (raw["capabilityToken"] === undefined) return {};
  return { capabilityToken: field(raw, "capabilityToken") };
};

const artifactPutOf = (raw: Raw): EndpointRequest => {
  const base64 = text(raw, "base64");
  if (base64 === undefined) throw new Malformed("'base64' must be a string");
  return {
    kind: "artifact.put",
    wire: WIRE_VERSION,
    sha256: matching(raw, "sha256", SHA256),
    size: whole(raw, "size"),
    offset: whole(raw, "offset"),
    base64,
    final: flagOf(raw, "final"),
  };
};

const parseKind = (raw: Raw): EndpointRequest => {
  const wire = WIRE_VERSION;
  switch (raw["kind"]) {
    case "invoke":
      return {
        kind: "invoke",
        wire,
        requestId: requestIdOf(raw),
        op: field(raw, "op"),
        ...(raw["args"] === undefined ? {} : { args: raw["args"] }),
        taskId: field(raw, "taskId"),
        opSeq: whole(raw, "opSeq"),
        opId: matching(raw, "opId", OP_ID),
        effect: effectOf(raw),
        taskScoped: flagOf(raw, "taskScoped"),
        ...tokenOf(raw),
        waitMs: waitOf(raw),
      };
    case "result":
      return { kind: "result", wire, requestId: requestIdOf(raw), waitMs: waitOf(raw) };
    case "artifact.read":
      return {
        kind: "artifact.read",
        wire,
        sha256: matching(raw, "sha256", SHA256),
        offset: whole(raw, "offset"),
        length: whole(raw, "length"),
      };
    case "artifact.put":
      return artifactPutOf(raw);
    case "ping":
      return { kind: "ping", wire };
    case "token.mint":
      return { kind: "token.mint", wire, input: raw["input"], ...tokenOf(raw) };
    case "events.read":
      return {
        kind: "events.read",
        wire,
        ...(raw["afterSeq"] === undefined ? {} : { afterSeq: whole(raw, "afterSeq") }),
        limit: whole(raw, "limit"),
        waitMs: waitOf(raw),
      };
    default:
      throw new Malformed(
        "'kind' must be invoke, result, artifact.read, artifact.put, events.read, ping or token.mint",
      );
  }
};

/** One request line, or the refusal it earns: another wire version first, then any bad field. */
export const parseRequest = (line: unknown): EndpointRequest | WireError => {
  if (!isRaw(line)) return malformed("a request is one JSON object");
  const wire = line["wire"];
  if (typeof wire !== "number") return malformed("'wire' must be a number");
  if (wire !== WIRE_VERSION) {
    return {
      code: "wire_version",
      message: `this endpoint speaks wire ${WIRE_VERSION}, the request wire ${wire}`,
      data: { expected: WIRE_VERSION, received: wire },
    };
  }
  try {
    return parseKind(line);
  } catch (error) {
    if (error instanceof Malformed) return malformed(error.message);
    throw error;
  }
};
