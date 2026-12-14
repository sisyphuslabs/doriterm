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
  statusOf,
} from "./recorded-command-core.ts";
import { poll, STATUS_YIELD_MS, WAIT_YIELD_MS } from "./recorded-command-poll.ts";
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
  let collected = core.initial.output;
  let omitted = core.initial.omittedBytes;
  let cursor = core.initial.lastSeq;
  if (hasExited(core.initial)) return exitOf(core, core.initial, collected, omitted);
  for (;;) {
    const polled = await poll(core, cursor, WAIT_YIELD_MS);
    if (polled === undefined) throw new CommandKilledError(core.handleId);
    collected += polled.frame.output;
    omitted += polled.omittedBytes;
    cursor = polled.frame.lastSeq;
    if (hasExited(polled.frame)) return exitOf(core, polled.frame, collected, omitted);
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
  let frame = core.latest;
  let omitted = core.initial.omittedBytes;
  for (;;) {
    const status = core.cachedStatus ?? statusOf(core, frame, omitted);
    const matched = until.includes(status.state);
    if (matched || isTerminal(status.state))
      return { status, matched, reason: matched ? "matched" : "terminal" };
    const remaining = deadline - core.clock.now();
    if (remaining <= 0) return { status, matched: false, reason: "timeout" };
    if (remaining < STATUS_YIELD_MS) {
      await core.clock.sleep(remaining);
      frame = core.latest;
      continue;
    }
    const polled = await poll(core, frame.lastSeq, Math.min(WAIT_YIELD_MS, remaining), {
      until,
      deadline,
    });
    if (polled !== undefined) {
      frame = polled.frame;
      omitted += polled.omittedBytes;
    }
  }
};
