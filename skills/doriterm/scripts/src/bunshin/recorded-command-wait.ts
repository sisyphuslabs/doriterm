// wait() and wait({ until, timeoutMs }) of bunshin's packages/machine-sdk/src/command-handle.ts.
import { TerminalLifecycleUnsupportedError } from "./command-errors.ts";
import type { CommandExit, CommandWaitOptions } from "./command-types.ts";
import { waitLimitMs } from "./wait-limit.ts";
import {
  assertAlive,
  type Core,
  exitOf,
  hasExited,
  isTerminal,
  killedSnapshot,
  readerFromStart,
  statusOf,
} from "./recorded-command-core.ts";
import { read, WAIT_YIELD_MS } from "./recorded-command-poll.ts";
import { CommandKilledError } from "./errors.ts";
import { COMMAND_STATES, type CommandState } from "./terminal-wire.ts";
import type { CommandStatus } from "./command-types.ts";

export type RecordedWaitResult = {
  readonly status: CommandStatus;
  readonly matched: boolean;
  readonly reason: "matched" | "timeout" | "terminal";
};

const isKnownState = (state: unknown): state is CommandState =>
  COMMAND_STATES.some((known) => known === state);

/** Collects every byte from the start on this waiter's own cursor and tally. */
export const waitExit = async (core: Core): Promise<CommandExit> => {
  assertAlive(core);
  const reader = readerFromStart(core.initial);
  let collected = "";
  for (;;) {
    const frame = await read(core, reader, WAIT_YIELD_MS);
    if (frame === undefined) throw new CommandKilledError(core.handleId);
    collected += frame.output;
    if (hasExited(frame)) return exitOf(core, frame, collected, reader.omitted);
  }
};

export const waitUntil = async (
  core: Core,
  options: CommandWaitOptions,
): Promise<RecordedWaitResult> => {
  const { until } = options;
  const timeoutMs = waitLimitMs(options);
  if (!Array.isArray(until) || until.length === 0 || !until.every(isKnownState))
    throw new TypeError("until must be a nonempty array of known terminal states");
  if (
    !core.supportsLifecycle &&
    until.some((state) => state === "waiting_input" || state === "starting")
  )
    throw new TerminalLifecycleUnsupportedError();
  const deadline =
    timeoutMs === undefined ? Number.POSITIVE_INFINITY : core.clock.now() + timeoutMs;
  const reader = { ...core.lastRead, omitted: core.initial.omittedBytes };
  let status = core.cachedStatus ?? statusOf(core, core.latest, reader.omitted);
  let gathered = "";
  for (;;) {
    const matched = until.includes(status.state);
    if (matched || isTerminal(status.state))
      return { status, matched, reason: matched ? "matched" : "terminal" };
    const remaining = deadline - core.clock.now();
    if (remaining <= 0) return { status, matched: false, reason: "timeout" };
    const frame = await read(core, reader, WAIT_YIELD_MS, { until, deadline });
    gathered += frame?.output ?? reader.unread;
    const seen = frame === undefined ? killedSnapshot(core) : statusOf(core, frame, reader.omitted);
    status = { ...seen, output: gathered };
  }
};
