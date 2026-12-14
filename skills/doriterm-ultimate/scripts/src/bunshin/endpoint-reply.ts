import { count, flag, isRaw, rawOf, text, type Raw } from "../json.ts";
import { eventsReadReplyOf } from "./fleet-events-wire.ts";
import {
  WIRE_ERRORS,
  type EndpointReply,
  type Outcome,
  type WireError,
  type WireErrorCode,
  type WorkerInfo,
} from "./wire.ts";

// The endpoint's reply line, parsed field by field. Anything that is not a reply this SDK knows
// parses to undefined, and the transport reports it as a failed invocation.

const wireCode = (value: unknown): WireErrorCode | undefined =>
  WIRE_ERRORS.find((code) => code === value);

export const wireErrorOf = (raw: Raw): WireError | undefined => {
  const code = wireCode(raw["code"]);
  const message = text(raw, "message");
  if (code === undefined || message === undefined) return undefined;
  const name = text(raw, "name");
  return {
    code,
    message,
    ...(name === undefined ? {} : { name }),
    ...("data" in raw ? { data: raw["data"] } : {}),
  };
};

const workerOf = (raw: Raw): WorkerInfo | undefined => {
  const pid = count(raw, "pid");
  const tree = text(raw, "tree");
  const wire = count(raw, "wire");
  const startedAtMs = count(raw, "startedAtMs");
  const machineId = text(raw, "machineId");
  if (
    pid === undefined ||
    tree === undefined ||
    wire === undefined ||
    startedAtMs === undefined ||
    machineId === undefined
  ) {
    return undefined;
  }
  return { pid, tree, wire, startedAtMs, machineId };
};

const outcomeOf = (raw: Raw): Outcome | undefined => {
  const state = raw["state"];
  if (state === "in-flight") return { state };
  if (state !== "terminal") return undefined;
  const settled = rawOf(raw["settled"]);
  if (settled["ok"] === true) return { state, settled: { ok: true, result: settled["result"] } };
  if (settled["ok"] !== false) return undefined;
  const error = wireErrorOf(rawOf(settled["error"]));
  return error === undefined ? undefined : { state, settled: { ok: false, error } };
};

export const parseEndpointReply = (value: unknown): EndpointReply | undefined => {
  if (!isRaw(value)) return undefined;
  if (value["ok"] === false) {
    const error = wireErrorOf(rawOf(value["error"]));
    return error === undefined ? undefined : { ok: false, error };
  }
  if (value["ok"] !== true) return undefined;
  const kind = value["kind"];
  if (kind === "artifact.read") {
    const base64 = text(value, "base64");
    const size = count(value, "size");
    if (base64 === undefined || size === undefined || typeof value["eof"] !== "boolean") {
      return undefined;
    }
    return { ok: true, kind, base64, size, eof: flag(value, "eof") };
  }
  if (kind === "token.mint") {
    const token = text(value, "token");
    const expiry = count(value, "expiry");
    return token === undefined || expiry === undefined
      ? undefined
      : { ok: true, kind, token, expiry };
  }
  if (kind === "events.read") return eventsReadReplyOf(value);
  if (kind === "artifact.put") {
    const received = count(value, "received");
    if (received === undefined || typeof value["stored"] !== "boolean") return undefined;
    return { ok: true, kind, received, stored: flag(value, "stored") };
  }
  const worker = workerOf(rawOf(value["worker"]));
  if (worker === undefined) return undefined;
  if (kind === "ping") return { ok: true, kind, worker };
  if (kind !== "invoke" && kind !== "result") return undefined;
  const requestId = text(value, "requestId");
  const outcome = outcomeOf(rawOf(value["outcome"]));
  if (requestId === undefined || outcome === undefined) return undefined;
  return { ok: true, kind, requestId, outcome, worker };
};
