import { spawnedGuard } from "./command-guard.ts";
import { commandHandle, type StartedCommand } from "./command.ts";
import { markedLine } from "./command-output.ts";
import type { CommandStatus, SpawnOptions } from "./command-types.ts";
import { onOf, type Remote } from "./remote.ts";

export const spawn = async (
  remote: Remote,
  command: string,
  options: SpawnOptions,
  now: () => number,
): Promise<StartedCommand> => {
  const { mark, line } = markedLine(command);
  const started = await remote.hc.terminal.run({
    line,
    ...onOf(remote),
    cwd: options.cwd,
    no_parent: true,
    no_notify: true,
  });
  return commandHandle(remote, started.address, now(), now, { guard: spawnedGuard, mark });
};

export const frameOf = (handleId: string, status: CommandStatus, startedAtMs?: number) => ({
  handleId,
  output: status.output,
  state: status.state,
  lifecycle: status.lifecycle,
  lastSeq: status.lastSeq,
  truncated: status.truncated,
  omittedBytes: status.omittedBytes,
  totalBytes: status.totalBytes,
  ...(status.exitCode === undefined ? {} : { exitCode: status.exitCode }),
  ...(startedAtMs === undefined ? {} : { startedAtMs }),
  elapsedMs: status.elapsedMs,
});
