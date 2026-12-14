// A recorder's reply, read at the boundary: a result passes through, an error becomes the
// TerminalInvokeError it was on the recorder's side, with its code and frame.
import { count, isRaw, type Raw, text } from "../src/json.ts";
import type { PtyRequest } from "./pty/protocol.ts";
import { TerminalInvokeError, type TerminalFrame } from "./pty/frame.ts";
import type { TerminalLifecycle } from "./pty/lifecycle.ts";

/** Sends one request to a session's recorder; `undefined` when nothing answers on its socket. */
export type Dial = (session: string, request: PtyRequest) => Promise<Raw | undefined>;

const LOST = ["unknown_handle", "agent_restarted", "exit_status_unavailable"] as const;
const isBool = (raw: Raw, key: string): boolean => typeof raw[key] === "boolean";

const lifecycleOf = (value: unknown): TerminalLifecycle | undefined => {
  if (!isRaw(value) || !isBool(value, "stdinOpen") || !isBool(value, "outputClosed")) {
    return undefined;
  }
  const outputClosed = value["outputClosed"] === true;
  const stdinOpen = value["stdinOpen"] === true;
  const state = text(value, "state");
  const exitCode = count(value, "exitCode");
  const reason = LOST.find((known) => known === value["reason"]);
  if (state === "starting" || state === "running" || state === "waiting_input") {
    return { state, stdinOpen, outputClosed };
  }
  if (state === "exited" && exitCode !== undefined) {
    return { state, exitCode, stdinOpen: false, outputClosed };
  }
  if (state === "killed") return { state, stdinOpen: false, outputClosed };
  if (state === "lost" && reason !== undefined) {
    return { state, reason, stdinOpen: false, outputClosed };
  }
  return undefined;
};

const STATES = ["running", "completed", "task-failed"] as const;

export const parseFrame = (value: unknown): TerminalFrame | undefined => {
  if (!isRaw(value) || !isBool(value, "truncated")) return undefined;
  const handleId = text(value, "handleId");
  const output = text(value, "output");
  const state = STATES.find((known) => known === value["state"]);
  const lifecycle = lifecycleOf(value["lifecycle"]);
  const numbers = ["lastSeq", "omittedBytes", "totalBytes", "startedAtMs", "elapsedMs"] as const;
  const [lastSeq, omittedBytes, totalBytes, startedAtMs, elapsedMs] = numbers.map((key) =>
    count(value, key),
  );
  if (
    handleId === undefined ||
    output === undefined ||
    state === undefined ||
    lifecycle === undefined ||
    lastSeq === undefined ||
    omittedBytes === undefined ||
    totalBytes === undefined ||
    startedAtMs === undefined ||
    elapsedMs === undefined
  ) {
    return undefined;
  }
  const exitCode = count(value, "exitCode");
  const effect = isRaw(value["stdinEffect"]) ? value["stdinEffect"] : undefined;
  const acceptedBytes = effect === undefined ? undefined : count(effect, "acceptedBytes");
  return {
    handleId,
    output,
    state,
    lifecycle,
    lastSeq,
    truncated: value["truncated"] === true,
    omittedBytes,
    totalBytes,
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(value["reason"] === "killed" ? { reason: "killed" } : {}),
    startedAtMs,
    elapsedMs,
    ...(effect === undefined || acceptedBytes === undefined
      ? {}
      : { stdinEffect: { acceptedBytes, observed: effect["observed"] === true } }),
  };
};

const unreadable = (session: string): TerminalInvokeError =>
  new TerminalInvokeError(
    "terminal_error",
    `the recorder of ${session} answered an unreadable reply`,
  );

/** The result of an `ok` reply as the recorder gave it, or its error thrown with code and frame. */
export const settleReply = (session: string, reply: Raw): unknown => {
  if (reply["ok"] === true && reply["result"] !== undefined) return reply["result"];
  const error = reply["error"];
  if (reply["ok"] !== false || !isRaw(error)) throw unreadable(session);
  const code = text(error, "code");
  const message = text(error, "message");
  if (code === undefined || message === undefined) throw unreadable(session);
  const result = parseFrame(error["result"]);
  throw new TerminalInvokeError(code, message, result === undefined ? undefined : { result });
};
