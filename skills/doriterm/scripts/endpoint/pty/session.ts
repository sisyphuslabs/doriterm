// One recorded command, answering as bunshin's terminal handlers do: waits as
// packages/machine-sdk/src/handlers-terminal-store.ts waits, lifecycle and stdinEffect as
// crates/bunshin-transport/src/loopback_terminal/lifecycle.rs reports them.
import type { CommandState } from "../../src/bunshin/command-types.ts";
import { type RetainedView, TerminalHeadTailBuffer, wholeCharacters } from "./buffer.ts";
import type { Clock } from "./clock.ts";
import {
  clampYield,
  frameOf,
  type KillAnswer,
  TerminalInvokeError,
  type TerminalFrame,
  type Timing,
} from "./frame.ts";
import {
  expectActivityAdmissible,
  type Facts,
  INVALID_LIFECYCLE_OPTIONS,
  isFinal,
  lifecycleOf,
  type Outcome,
  quietBoundaryMs,
  stdinOpen,
  type TerminalLifecycle,
} from "./lifecycle.ts";
import type { ExitStatus, PtySize, PtySpawner } from "./spawner.ts";

export type FrameRequest = {
  readonly lastSeq?: number;
  readonly yieldMs?: number;
  readonly until?: readonly CommandState[];
};

export type WriteRequest = {
  readonly data: string;
  readonly lastSeq?: number;
  readonly yieldMs?: number;
  readonly expectActivityMs?: number;
};

export type FinalState = {
  readonly lifecycle: TerminalLifecycle;
  readonly view: RetainedView;
  readonly timing: Timing;
};

export type Session = {
  readonly handleId: string;
  readonly frame: (request: FrameRequest) => Promise<TerminalFrame>;
  readonly write: (request: WriteRequest) => Promise<TerminalFrame>;
  readonly kill: () => Promise<KillAnswer>;
  /** Keystrokes from the person at the recorder's own terminal. */
  readonly type: (bytes: Uint8Array) => void;
  readonly resize: (size: PtySize) => void;
  /** Settles once the exit is known and the output closed or drained. */
  readonly ended: Promise<FinalState>;
};

export type SessionOptions = {
  readonly handleId: string;
  readonly argv: readonly string[];
  readonly size: PtySize;
  readonly spawner: PtySpawner;
  readonly clock: Clock;
  readonly tee?: (bytes: Uint8Array) => void;
};

/** Bytes a PTY may still deliver after the exit; bunshin-transport host_snapshot drains them too. */
export const OUTPUT_DRAIN_MS = 1_000;
const DEFAULT_WAIT_YIELD_MS = 1_000;
const NO_ACTIVITY = "stdin was accepted but no terminal activity was observed; do not resend";

const exitOutcome = (status: ExitStatus): Outcome => {
  if (status.exitCode !== null) return { kind: "exited", exitCode: status.exitCode };
  if (status.signal !== null) return { kind: "exited", exitCode: 128 + status.signal };
  return { kind: "lost" };
};

export const startSession = (options: SessionOptions): Session => {
  const { clock, handleId } = options;
  const buffer = new TerminalHeadTailBuffer();
  const startedAt = clock.now();
  const startedAtMs = clock.epochMs();
  let facts: Facts = { outcome: { kind: "live" }, outputClosed: false, quietSinceMs: startedAt };
  let release: () => void = () => {};
  let changed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const notify = (next: Partial<Facts>): void => {
    facts = { ...facts, ...next };
    release();
    changed = new Promise<void>((resolve) => {
      release = resolve;
    });
  };

  const spawned = options.spawner(
    { argv: options.argv, size: options.size },
    {
      data: (bytes) => {
        buffer.append(bytes);
        options.tee?.(bytes);
        notify({ quietSinceMs: clock.now() });
      },
      closed: () => notify({ outputClosed: true }),
    },
  );
  const settle = (outcome: Outcome): void => {
    if (facts.outcome.kind === "live") notify({ outcome });
  };
  const exited = spawned.exited.then(
    (status) => settle(exitOutcome(status)),
    () => settle({ kind: "lost" }),
  );

  const lifecycle = (): TerminalLifecycle => lifecycleOf(facts, clock.now());
  const timing = (): Timing => ({ startedAtMs, elapsedMs: Math.round(clock.now() - startedAt) });
  // A character cut by the PTY's block size is shown once its rest is here; one still unfinished
  // when the program goes quiet or its output closes will not be finished, and is shown as it is.
  const shown = (seen: TerminalLifecycle, cursor?: number): RetainedView =>
    seen.state === "running" && !seen.outputClosed
      ? wholeCharacters(buffer.view(), cursor)
      : buffer.view();
  const current = (lastSeq?: number): TerminalFrame => {
    const seen = lifecycle();
    return frameOf(handleId, shown(seen, lastSeq), seen, timing(), lastSeq);
  };

  // A wait wakes on every change and at the instant the quiet window would turn waiting_input.
  const observeUntil = async (
    matched: (now: TerminalLifecycle) => boolean,
    deadline: number,
  ): Promise<TerminalLifecycle> => {
    for (;;) {
      const now = clock.now();
      const seen = lifecycle();
      if (matched(seen) || isFinal(seen) || now >= deadline) return seen;
      const boundary = quietBoundaryMs(facts);
      const wake =
        boundary !== undefined && boundary > now ? Math.min(boundary, deadline) : deadline;
      await clock.wait(changed, wake - now);
    }
  };

  const ended = (async (): Promise<FinalState> => {
    await exited;
    const drainUntil = clock.now() + OUTPUT_DRAIN_MS;
    while (!facts.outputClosed && clock.now() < drainUntil) {
      await clock.wait(changed, drainUntil - clock.now());
    }
    spawned.close();
    return { lifecycle: lifecycle(), view: buffer.view(), timing: timing() };
  })();

  let killed = false;
  return {
    handleId,
    ended,
    type: (bytes) => {
      if (bytes.byteLength === 0 || !stdinOpen(facts)) return;
      spawned.write(bytes);
      notify({ quietSinceMs: clock.now() });
    },
    resize: (size) => spawned.resize(size),
    frame: async ({ lastSeq, yieldMs, until }) => {
      if (until !== undefined && until.length === 0) {
        throw new TerminalInvokeError("malformed_input", INVALID_LIFECYCLE_OPTIONS);
      }
      const deadline = clock.now() + clampYield(yieldMs, DEFAULT_WAIT_YIELD_MS);
      // New output is output past the caller's cursor: bytes that arrived before this request
      // but after the caller's last look answer at once instead of waiting out the yield.
      const total = shown(lifecycle()).totalBytes;
      const cursor = lastSeq ?? total;
      await observeUntil(
        (seen) =>
          until === undefined
            ? shown(seen).totalBytes > cursor || facts.outputClosed
            : until.includes(seen.state),
        deadline,
      );
      return current(lastSeq);
    },
    write: async ({ data, lastSeq, yieldMs, expectActivityMs }) => {
      if (expectActivityMs !== undefined && !expectActivityAdmissible(expectActivityMs, data)) {
        throw new TerminalInvokeError("malformed_input", INVALID_LIFECYCLE_OPTIONS);
      }
      const budget = expectActivityMs ?? clampYield(yieldMs, data === "" ? 1_000 : 250);
      const deadline = clock.now() + budget;
      if (!stdinOpen(facts))
        throw new TerminalInvokeError("stdin_closed", "terminal stdin is closed");
      const bytes = new TextEncoder().encode(data);
      const before = buffer.view().totalBytes;
      if (bytes.byteLength > 0) {
        spawned.write(bytes);
        notify({ quietSinceMs: clock.now() });
      }
      const grew = (): boolean => buffer.view().totalBytes > before || facts.outputClosed;
      const seen = await observeUntil(grew, deadline);
      const frame = current(lastSeq);
      if (expectActivityMs === undefined) return frame;
      const observed = grew() || isFinal(seen);
      const effected = { ...frame, stdinEffect: { acceptedBytes: bytes.byteLength, observed } };
      if (!observed) {
        throw new TerminalInvokeError("stdin_activity_timeout", NO_ACTIVITY, { result: effected });
      }
      return effected;
    },
    // loopback_terminal/kill.rs: the first kill ends the program and pins the tombstone; every
    // later kill of the same handle answers the same without touching the process again.
    kill: async () => {
      if (!killed) {
        killed = true;
        settle({ kind: "killed" });
        spawned.kill();
        await exited;
        notify({ outputClosed: true });
      }
      return { handleId, state: "task-failed", reason: "killed", lifecycle: lifecycle() };
    },
  };
};
