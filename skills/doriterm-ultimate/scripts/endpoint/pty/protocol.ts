// What a client says to a recorder on `<sockets>/pty/<session>.sock`: one JSON request per line,
// one JSON reply per line, in order.
import type { CommandState } from "../../src/bunshin/command-types.ts";
import { isRaw, parseJson, type Raw } from "../../src/json.ts";
import { type KillAnswer, TerminalInvokeError, type TerminalFrame } from "./frame.ts";
import { INVALID_LIFECYCLE_OPTIONS, parseUntil } from "./lifecycle.ts";

export type PtyFrameRequest = {
  readonly kind: "frame";
  readonly lastSeq?: number;
  readonly yieldMs?: number;
  readonly until?: readonly CommandState[];
};
export type PtyWriteRequest = {
  readonly kind: "write";
  readonly data: string;
  readonly lastSeq?: number;
  readonly yieldMs?: number;
  readonly expectActivityMs?: number;
};
export type PtyKillRequest = { readonly kind: "kill" };
export type PtyRequest = PtyFrameRequest | PtyWriteRequest | PtyKillRequest;

export type PtyError = {
  readonly code: string;
  readonly message: string;
  readonly result?: TerminalFrame;
};

export type PtyReply =
  | { readonly ok: true; readonly kind: "frame" | "write"; readonly result: TerminalFrame }
  | { readonly ok: true; readonly kind: "kill"; readonly result: KillAnswer }
  | { readonly ok: false; readonly error: PtyError };

const malformed = (message: string): TerminalInvokeError =>
  new TerminalInvokeError("malformed_input", message);

const cursorField = (raw: Raw, key: string): { readonly [key: string]: number } => {
  const value = raw[key];
  if (value === undefined) return {};
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw malformed(`${key} must be a non-negative safe integer`);
  }
  return { [key]: value };
};

const untilField = (raw: Raw): { readonly until?: readonly CommandState[] } => {
  if (raw["until"] === undefined) return {};
  const until = parseUntil(raw["until"]);
  if (until === undefined) throw malformed(INVALID_LIFECYCLE_OPTIONS);
  return { until };
};

export const parseRequest = (line: string): PtyRequest => {
  const raw = parseJson(line);
  if (!isRaw(raw)) throw malformed("a request is one JSON object per line");
  switch (raw["kind"]) {
    case "frame":
      return {
        kind: "frame",
        ...cursorField(raw, "lastSeq"),
        ...cursorField(raw, "yieldMs"),
        ...untilField(raw),
      };
    case "write": {
      const data = raw["data"];
      if (typeof data !== "string") throw malformed("data must be a string");
      return {
        kind: "write",
        data,
        ...cursorField(raw, "lastSeq"),
        ...cursorField(raw, "yieldMs"),
        ...cursorField(raw, "expectActivityMs"),
      };
    }
    case "kill":
      return { kind: "kill" };
    default:
      throw malformed("kind must be frame, write or kill");
  }
};

export const errorReply = (error: unknown): PtyReply => {
  if (error instanceof TerminalInvokeError) {
    const result = error.result === undefined ? {} : { result: error.result };
    return { ok: false, error: { code: error.code, message: error.message, ...result } };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, error: { code: "terminal_error", message } };
};
