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
  statusOf,
} from "./recorded-command-core.ts";
import { translate } from "./recorded-command-failure.ts";
import { poll, STATUS_YIELD_MS, WAIT_YIELD_MS } from "./recorded-command-poll.ts";
import { type RecordedWaitResult, waitExit, waitUntil } from "./recorded-command-wait.ts";
import { recordedWriter } from "./recorded-command-write.ts";
import { LIFECYCLE_FEATURE, parseTerminalResult, type TerminalOps } from "./terminal-wire.ts";

/** An exited command is finished knowledge: the machine reaps it, so its last frame is served. */
const status = async (core: Core): Promise<CommandStatus> => {
  if (core.cachedStatus !== undefined) return core.cachedStatus;
  if (hasExited(core.latest)) {
    core.statusCursor = core.latest.lastSeq;
    return statusOf(core, core.latest, core.statusOmitted);
  }
  const polled = await poll(core, core.statusCursor, STATUS_YIELD_MS);
  if (polled === undefined) return killedSnapshot(core);
  core.statusCursor = polled.frame.lastSeq;
  core.statusOmitted += polled.omittedBytes;
  return statusOf(core, polled.frame, core.statusOmitted);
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
  if (core.initial.output.length > 0) yield core.initial.output;
  if (hasExited(core.initial)) return;
  let cursor = core.initial.lastSeq;
  while (!core.killed) {
    const polled = await poll(core, cursor, WAIT_YIELD_MS);
    if (polled === undefined) return;
    cursor = polled.frame.lastSeq;
    if (polled.frame.output.length > 0) yield polled.frame.output;
    if (hasExited(polled.frame)) return;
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
    status: () => status(core),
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
