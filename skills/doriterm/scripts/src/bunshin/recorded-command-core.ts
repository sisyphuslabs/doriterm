// The state one recorded command keeps and how a frame reads as a status or an exit, ported from
// the Command class of bunshin's packages/machine-sdk/src/command-handle.ts.
import type { CommandExit, CommandStatus } from "./command-types.ts";
import { CommandHandleLostError, CommandKilledError } from "./errors.ts";
import { inTurns } from "./in-turn.ts";
import type {
  CommandState,
  TerminalLifecycle,
  TerminalOps,
  TerminalResult,
} from "./terminal-wire.ts";

export type Clock = {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<unknown>;
};

/** Where one consumer stands: the text it holds but has not handed out, and where to read on. */
export type Reader = { unread: string; cursor: number; omitted: number };

export type Core = {
  readonly ops: TerminalOps;
  readonly handleId: string;
  /** The `exec_command` frame: every consumer starts from its output and what it had dropped. */
  readonly initial: TerminalResult;
  readonly clock: Clock;
  readonly firstSeenAt: number;
  readonly supportsLifecycle: boolean;
  /** The newest frame any call got: what the command's state is, never where a reader stands. */
  latest: TerminalResult;
  /** Where the latest read ended; wait({ until }) starts there. */
  lastRead: Pick<Reader, "unread" | "cursor">;
  readonly statusReader: Reader;
  /** What status() answered at the end, and answers from then on. */
  statusEnd: CommandStatus | undefined;
  readonly inStatusTurn: ReturnType<typeof inTurns>;
  cachedStatus: CommandStatus | undefined;
  killed: boolean;
  killing: Promise<void> | undefined;
};

export const readerFromStart = (initial: TerminalResult): Reader => ({
  unread: initial.output,
  cursor: initial.lastSeq,
  omitted: initial.omittedBytes,
});

export const coreOf = (
  ops: TerminalOps,
  initial: TerminalResult,
  clock: Clock,
  supportsLifecycle: boolean,
): Core => ({
  ops,
  handleId: initial.handleId,
  initial,
  clock,
  firstSeenAt: clock.now(),
  supportsLifecycle,
  latest: initial,
  lastRead: readerFromStart(initial),
  statusReader: readerFromStart(initial),
  statusEnd: undefined,
  inStatusTurn: inTurns(),
  cachedStatus: undefined,
  killed: false,
  killing: undefined,
});

export const isTerminal = (state: CommandState): boolean =>
  state === "exited" || state === "killed" || state === "lost";

export const hasExited = (frame: TerminalResult): boolean =>
  frame.state === "completed" ||
  (frame.lifecycle !== undefined && isTerminal(frame.lifecycle.state));

export const lifecycleArgs = (core: Core): { readonly lifecycleVersion?: 1 } =>
  core.supportsLifecycle ? { lifecycleVersion: 1 } : {};

export const assertAlive = (core: Core): void => {
  if (core.killed) throw new CommandKilledError(core.handleId);
};

/** The machine measures elapsed time on its own clock; a remote stamp minus ours would be skew. */
const elapsedOf = (core: Core, frame: TerminalResult): number =>
  frame.elapsedMs ?? Math.round(core.clock.now() - core.firstSeenAt);

export const statusOf = (
  core: Core,
  frame: TerminalResult,
  omittedBytes: number,
): CommandStatus => {
  const lifecycle: TerminalLifecycle =
    core.supportsLifecycle && frame.lifecycle !== undefined
      ? frame.lifecycle
      : frame.state === "completed"
        ? { state: "exited", exitCode: frame.exitCode ?? 0, stdinOpen: false, outputClosed: true }
        : { state: "running", stdinOpen: true, outputClosed: false };
  const exitCode = lifecycle.state === "exited" ? lifecycle.exitCode : frame.exitCode;
  return {
    state: lifecycle.state,
    lifecycle,
    elapsedMs: elapsedOf(core, frame),
    output: frame.output,
    truncated: omittedBytes > 0,
    omittedBytes,
    totalBytes: frame.totalBytes,
    lastSeq: frame.lastSeq,
    ...(exitCode === undefined ? {} : { exitCode }),
  };
};

export const killedSnapshot = (core: Core): CommandStatus =>
  core.cachedStatus ?? {
    ...statusOf(core, core.latest, core.statusReader.omitted),
    state: "killed",
    lifecycle: { state: "killed", stdinOpen: false, outputClosed: true },
  };

export const exitOf = (
  core: Core,
  frame: TerminalResult,
  collected: string,
  omittedBytes: number,
): CommandExit => {
  if (frame.lifecycle?.state === "killed") throw new CommandKilledError(core.handleId);
  if (frame.lifecycle?.state === "lost")
    throw new CommandHandleLostError(core.handleId, frame.lifecycle.reason);
  return {
    exitCode: frame.exitCode ?? 0,
    output: collected,
    durationMs: elapsedOf(core, frame),
    truncated: omittedBytes > 0,
    omittedBytes,
  };
};
