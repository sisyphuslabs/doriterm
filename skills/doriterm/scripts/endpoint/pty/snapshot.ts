import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { count, isRaw, parseJson, type Raw, text } from "../../src/json.ts";
import { viewOf } from "./buffer.ts";
import { frameOf, TerminalInvokeError, type TerminalFrame } from "./frame.ts";
import { INVALID_LIFECYCLE_OPTIONS, type TerminalLifecycle } from "./lifecycle.ts";
import { ptyPaths, removeOwned, type Roots } from "./paths.ts";
import type { FinalState, FrameRequest } from "./session.ts";

const SNAPSHOT_VERSION = 1;

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

/** Written to a temp file and renamed over the snapshot, so a reader never sees half of one. */
export const writeFinalSnapshot = (
  roots: Roots,
  session: string,
  handleId: string,
  final: FinalState,
  start?: string,
): void => {
  const paths = ptyPaths(roots, session);
  mkdirSync(paths.snapshotsDir, { recursive: true, mode: 0o700 });
  const body = {
    version: SNAPSHOT_VERSION,
    start,
    handleId,
    lifecycle: final.lifecycle,
    head: b64(final.view.head),
    tail: b64(final.view.tail),
    totalBytes: final.view.totalBytes,
    omittedBytes: final.view.omittedBytes,
    startedAtMs: final.timing.startedAtMs,
    elapsedMs: final.timing.elapsedMs,
  };
  try {
    writeFileSync(paths.snapshotTemp, `${JSON.stringify(body)}\n`, { mode: 0o600 });
    renameSync(paths.snapshotTemp, paths.snapshot);
  } catch (error) {
    removeOwned(roots, session, "snapshotTemp");
    throw error;
  }
};

const isBool = (raw: Raw, key: string): boolean => typeof raw[key] === "boolean";

const lifecycleFrom = (value: unknown): TerminalLifecycle | undefined => {
  if (!isRaw(value) || !isBool(value, "outputClosed")) return undefined;
  const outputClosed = value["outputClosed"] === true;
  const exitCode = count(value, "exitCode");
  const reason = text(value, "reason");
  const state = text(value, "state");
  if (state === "exited" && exitCode !== undefined) {
    return { state: "exited", exitCode, stdinOpen: false, outputClosed };
  }
  if (state === "killed") return { state: "killed", stdinOpen: false, outputClosed };
  const lostReason =
    reason === "unknown_handle" ||
    reason === "agent_restarted" ||
    reason === "exit_status_unavailable";
  if (state === "lost" && lostReason)
    return { state: "lost", reason, stdinOpen: false, outputClosed };
  return undefined;
};

const corrupt = (path: string): TerminalInvokeError =>
  new TerminalInvokeError("terminal_error", `final snapshot ${path} is unreadable`);

/**
 * Answers a frame from the snapshot a finished session left; it is final, so nothing is waited for.
 * With `start`, the snapshot of another start is no snapshot.
 */
export const readFinalFrame = (
  roots: Roots,
  session: string,
  request: FrameRequest,
  start?: string,
): TerminalFrame | undefined => {
  if (request.until !== undefined && request.until.length === 0) {
    throw new TerminalInvokeError("malformed_input", INVALID_LIFECYCLE_OPTIONS);
  }
  const path = ptyPaths(roots, session).snapshot;
  const raw = parseJson(readFileSync(path, "utf8"));
  if (!isRaw(raw) || raw["version"] !== SNAPSHOT_VERSION) throw corrupt(path);
  if (start !== undefined && raw["start"] !== start) return undefined;
  const lifecycle = lifecycleFrom(raw["lifecycle"]);
  const handleId = text(raw, "handleId");
  const head = text(raw, "head");
  const tail = text(raw, "tail");
  const totalBytes = count(raw, "totalBytes");
  const startedAtMs = count(raw, "startedAtMs");
  const elapsedMs = count(raw, "elapsedMs");
  if (
    lifecycle === undefined ||
    handleId === undefined ||
    head === undefined ||
    tail === undefined ||
    totalBytes === undefined ||
    startedAtMs === undefined ||
    elapsedMs === undefined
  ) {
    throw corrupt(path);
  }
  const view = viewOf(Buffer.from(head, "base64"), Buffer.from(tail, "base64"), totalBytes);
  if (view.omittedBytes < 0 || view.omittedBytes !== count(raw, "omittedBytes"))
    throw corrupt(path);
  return frameOf(handleId, view, lifecycle, { startedAtMs, elapsedMs }, request.lastSeq);
};
