// The terminal result of bunshin's packages/protocol/src/mesh.ts (terminalResult) and its errors.
import { type RetainedView, TerminalBufferCursorError, textAfter } from "./buffer.ts";
import { resultState, type TerminalLifecycle } from "./lifecycle.ts";

export class TerminalInvokeError extends Error {
  readonly code: string;
  /** The frame bunshin attaches to a failure that still has one (`stdin_activity_timeout`). */
  readonly result: TerminalFrame | undefined;

  constructor(
    code: string,
    message: string,
    options?: { readonly cause?: unknown; readonly result?: TerminalFrame },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "TerminalInvokeError";
    this.code = code;
    this.result = options?.result;
  }
}

export type StdinEffect = { readonly acceptedBytes: number; readonly observed: boolean };

export type TerminalFrame = {
  readonly handleId: string;
  readonly output: string;
  readonly state: "running" | "completed" | "task-failed";
  readonly lifecycle: TerminalLifecycle;
  readonly lastSeq: number;
  readonly truncated: boolean;
  readonly omittedBytes: number;
  readonly totalBytes: number;
  readonly exitCode?: number;
  readonly reason?: "killed";
  readonly startedAtMs: number;
  readonly elapsedMs: number;
  readonly stdinEffect?: StdinEffect;
};

export type KillAnswer = {
  readonly handleId: string;
  readonly state: "task-failed";
  readonly reason: "killed";
  readonly lifecycle: TerminalLifecycle;
};

export type Timing = { readonly startedAtMs: number; readonly elapsedMs: number };

export const frameOf = (
  handleId: string,
  view: RetainedView,
  lifecycle: TerminalLifecycle,
  timing: Timing,
  lastSeq?: number,
): TerminalFrame => ({
  handleId,
  output: replay(view, lastSeq),
  state: resultState(lifecycle),
  lifecycle,
  lastSeq: view.totalBytes,
  truncated: view.omittedBytes > 0,
  omittedBytes: view.omittedBytes,
  totalBytes: view.totalBytes,
  ...(lifecycle.state === "exited" ? { exitCode: lifecycle.exitCode } : {}),
  ...(lifecycle.state === "killed" ? { reason: "killed" } : {}),
  startedAtMs: timing.startedAtMs,
  elapsedMs: timing.elapsedMs,
});

// handlers-terminal-store.ts resultFor: a cursor past the end is malformed input, an evicted one a gap.
const replay = (view: RetainedView, lastSeq: number | undefined): string => {
  try {
    return textAfter(view, lastSeq);
  } catch (error) {
    if (!(error instanceof TerminalBufferCursorError)) throw error;
    const code = error.kind === "cursor_past_end" ? "malformed_input" : "replay_gap";
    throw new TerminalInvokeError(code, error.message, { cause: error });
  }
};

/** bunshin's clamp_yield: an unset yield takes the default, a set one stays within 250 ms to 10 s. */
export const clampYield = (raw: number | undefined, defaultMs: number): number =>
  raw === undefined ? defaultMs : Math.min(10_000, Math.max(250, raw));
