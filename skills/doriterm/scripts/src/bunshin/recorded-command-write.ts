// write() of bunshin's packages/machine-sdk/src/command-handle.ts: any bytes as given, and with
// `expectActivityMs` the machine reports whether the input caused terminal activity.
import { TerminalLifecycleUnsupportedError } from "./command-errors.ts";
import type { CommandWriteResult } from "./command-types.ts";
import { assertAlive, type Core, lifecycleArgs, statusOf } from "./recorded-command-core.ts";
import { machineCode, machineResult, translate } from "./recorded-command-failure.ts";
import { STATUS_YIELD_MS } from "./recorded-command-poll.ts";
import { StdinActivityTimeoutError } from "./errors.ts";
import {
  parseTerminalResult,
  TERMINAL_MAX_YIELD_MS,
  TERMINAL_YIELD_MIN_MS,
} from "./terminal-wire.ts";

export type CommandWriteOptions = { readonly expectActivityMs: number };

const checkGate = (core: Core, data: string, expectActivityMs: number | undefined): void => {
  if (
    typeof data !== "string" ||
    data.length === 0 ||
    !Number.isInteger(expectActivityMs) ||
    expectActivityMs === undefined ||
    expectActivityMs < TERMINAL_YIELD_MIN_MS ||
    expectActivityMs > TERMINAL_MAX_YIELD_MS
  )
    throw new TypeError(
      "stdin activity gate requires nonempty data and expectActivityMs in 250..10000",
    );
  if (!core.supportsLifecycle) throw new TerminalLifecycleUnsupportedError();
};

/** A machine that refuses for lack of activity still says how many bytes it accepted. */
const activityTimeout = (core: Core, error: unknown): StdinActivityTimeoutError => {
  const frame = parseTerminalResult(machineResult(error), "stdin activity timeout result");
  if (frame.stdinEffect === undefined)
    throw new TypeError("stdin activity timeout is missing acceptedBytes");
  if (!core.killed) core.latest = frame;
  return new StdinActivityTimeoutError(
    statusOf(core, frame, core.statusReader.omitted),
    frame.stdinEffect.acceptedBytes,
  );
};

const send = async (
  core: Core,
  data: string,
  expectActivityMs: number | undefined,
): Promise<CommandWriteResult | undefined> => {
  const frame = parseTerminalResult(
    await core.ops.write_stdin({
      handle_id: core.handleId,
      data,
      yield_ms: STATUS_YIELD_MS,
      ...lifecycleArgs(core),
      ...(expectActivityMs === undefined ? {} : { expectActivityMs }),
    }),
    "write_stdin result",
  );
  if (!core.killed) core.latest = frame;
  if (expectActivityMs === undefined) return undefined;
  if (frame.stdinEffect === undefined)
    throw new TypeError("write_stdin result is missing stdinEffect");
  const status = statusOf(core, frame, core.statusReader.omitted);
  core.lastRead = { unread: "", cursor: frame.lastSeq };
  if (!frame.stdinEffect.observed)
    throw new StdinActivityTimeoutError(status, frame.stdinEffect.acceptedBytes);
  return { status, stdinEffect: frame.stdinEffect };
};

export const recordedWriter = (core: Core) => {
  function write(data: string): Promise<void>;
  function write(data: string, options: CommandWriteOptions): Promise<CommandWriteResult>;
  async function write(
    data: string,
    options?: CommandWriteOptions,
  ): Promise<void | CommandWriteResult> {
    assertAlive(core);
    const expectActivityMs = options?.expectActivityMs;
    if (options !== undefined) checkGate(core, data, expectActivityMs);
    try {
      return await send(core, data, expectActivityMs);
    } catch (error) {
      if (machineCode(error) === "stdin_activity_timeout") throw activityTimeout(core, error);
      throw translate(core, error);
    }
  }
  return write;
};
