// A command started on a machine that records its terminal bytes: bunshin's CommandHandle
// (packages/machine-sdk/src/command-handle.ts) over the four terminal operations.
import type { CommandHandle, StartedCommand } from "./command.ts";
import type {
  CommandExit,
  CommandStatus,
  CommandWaitOptions,
  SpawnOptions,
} from "./command-types.ts";
import {
  type Clock,
  type Core,
  coreOf,
  hasExited,
  killedSnapshot,
  lifecycleArgs,
  readerFromStart,
  statusOf,
} from "./recorded-command-core.ts";
import { translate } from "./recorded-command-failure.ts";
import { read, STATUS_YIELD_MS, WAIT_YIELD_MS } from "./recorded-command-poll.ts";
import { type RecordedWaitResult, waitExit, waitUntil } from "./recorded-command-wait.ts";
import { recordedWriter } from "./recorded-command-write.ts";
import { LIFECYCLE_FEATURE, parseTerminalResult, type TerminalOps } from "./terminal-wire.ts";

const status = async (core: Core): Promise<CommandStatus> => {
  const known = core.cachedStatus ?? core.statusEnd;
  if (known !== undefined) return known;
  const frame = await read(core, core.statusReader, STATUS_YIELD_MS);
  if (frame === undefined) return killedSnapshot(core);
  const answer = statusOf(core, frame, core.statusReader.omitted);
  if (hasExited(frame)) core.statusEnd = answer;
  return answer;
};

/** A kill becomes final only once the machine confirms it; a failed kill leaves it running. */
const sendKill = async (core: Core): Promise<void> => {
  try {
    await core.ops.kill_terminal({ handle_id: core.handleId, ...lifecycleArgs(core) });
  } catch (error) {
    throw translate(core, error);
  }
  core.killed = true;
  core.cachedStatus = killedSnapshot(core);
};

const kill = async (core: Core): Promise<void> => {
  if (core.killed) return;
  if (core.killing !== undefined) return core.killing;
  const attempt = sendKill(core);
  core.killing = attempt;
  try {
    await attempt;
  } finally {
    core.killing = undefined;
  }
};

async function* stream(core: Core): AsyncGenerator<string, void, void> {
  if (core.killed) return;
  const reader = readerFromStart(core.initial);
  if (reader.unread.length > 0) yield reader.unread;
  reader.unread = "";
  while (!core.killed) {
    const frame = await read(core, reader, WAIT_YIELD_MS);
    if (frame === undefined) return;
    if (frame.output.length > 0) yield frame.output;
    if (hasExited(frame)) return;
  }
}

const handleOf = (core: Core) => {
  function wait(): Promise<CommandExit>;
  function wait(options: CommandWaitOptions): Promise<RecordedWaitResult>;
  function wait(options?: CommandWaitOptions): Promise<CommandExit | RecordedWaitResult> {
    return options === undefined ? waitExit(core) : waitUntil(core, options);
  }
  return {
    handleId: core.handleId,
    status: () => core.inStatusTurn(() => status(core)),
    wait,
    write: recordedWriter(core),
    output: () => stream(core),
    kill: () => kill(core),
  } satisfies CommandHandle;
};

/** Starts `command` and answers what command-spawn.ts answers, so the two can be swapped. */
export const spawnRecorded = async (
  ops: TerminalOps,
  features: readonly string[],
  command: string,
  options: SpawnOptions,
  now: () => number,
  sleep: Clock["sleep"] = Bun.sleep,
): Promise<StartedCommand> => {
  const supportsLifecycle = features.includes(LIFECYCLE_FEATURE);
  const frame = parseTerminalResult(
    await ops.exec_command({
      cmd: command,
      yield_ms: STATUS_YIELD_MS,
      ...(supportsLifecycle ? { lifecycleVersion: 1 } : {}),
      ...(options.cwd === undefined ? {} : { workdir: options.cwd }),
    }),
    "exec_command result",
  );
  const core = coreOf(ops, frame, { now, sleep }, supportsLifecycle);
  const handle = handleOf(core);
  return { handle, read: handle.status };
};
