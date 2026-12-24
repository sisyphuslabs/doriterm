// A machine's spawn and four terminal tools. On a machine whose executor runs they are pty
// recordings kept there (bytes as written, cursors, the exit, a worker restart survived); on one
// without Bun they stay the caller-side hc path of terminalTools and command-spawn.ts.
import { onCallerSide } from "./capability-scope.ts";
import { ARTIFACT_WRITE_FEATURE } from "./artifact-write.ts";
import { spawn } from "./command-spawn.ts";
import type { SpawnOptions } from "./command-types.ts";
import { type Executor, isNoBun, routed } from "./executor.ts";
import { isRaw, rawOf } from "../json.ts";
import type { MachineRow } from "./machine-row.ts";
import { spawnRecorded } from "./recorded-command.ts";
import type { Remote } from "./remote.ts";
import { terminalTools } from "./terminal-tools.ts";
import { LIFECYCLE_FEATURE, type TerminalOps } from "./terminal-wire.ts";

type On = <T>(operation: string, work: () => Promise<T>) => Promise<T>;
type ToolName = keyof TerminalOps;

/**
 * hc addresses a terminal on another machine as `<machine>/<id>`, and a caller-side handle carries
 * that form; the executor knows its terminals by the bare id. Handles leave in the caller's form,
 * so one id names the terminal for every client, and arrive at the executor bare.
 */
export const handleAddress = (on: string | undefined) => {
  const prefix = on === undefined ? undefined : `${on}/`;
  return {
    /** The terminal tools name the field `handle_id`, process.info `handleId`. */
    toWire: (args: unknown): unknown => {
      const raw = rawOf(args);
      const key = ["handle_id", "handleId"].find((each) => typeof raw[each] === "string");
      const id = key === undefined ? "" : String(raw[key]);
      return key !== undefined && prefix !== undefined && id.startsWith(prefix)
        ? { ...raw, [key]: id.slice(prefix.length) }
        : args;
    },
    fromWire: (result: unknown): unknown => {
      const id = rawOf(result)["handleId"];
      return prefix !== undefined && isRaw(result) && typeof id === "string" && !id.includes("/")
        ? { ...result, handleId: `${prefix}${id}` }
        : result;
    },
  };
};

const EXECUTOR_FEATURES = [LIFECYCLE_FEATURE, ARTIFACT_WRITE_FEATURE];

/** What a machine can do: an executor adds bunshin's terminal lifecycle, artifact write and tree transfer. */
export const featuresOf = (executor: Executor, row: MachineRow): readonly string[] =>
  executor.serves(row.id)
    ? [
        ...row.protocolFeatures,
        ...EXECUTOR_FEATURES.filter((feature) => !row.protocolFeatures.includes(feature)),
      ]
    : row.protocolFeatures;

export const machineTerminals = (
  remote: Remote,
  row: MachineRow,
  now: () => number,
  executor: Executor,
  on: On,
) => {
  const { keep, tools } = terminalTools(remote, now, on);
  const address = handleAddress(remote.on);
  const onExecutor = (op: ToolName) => async (args: unknown) =>
    address.fromWire(await executor.invoke(remote, row.id, op, address.toWire(args)));
  // A recorded handle's later calls go to the executor that holds its recording.
  const recorded: TerminalOps = {
    exec_command: onExecutor("exec_command"),
    write_stdin: onExecutor("write_stdin"),
    wait_for_command: onExecutor("wait_for_command"),
    kill_terminal: onExecutor("kill_terminal"),
  };
  const tool = (op: ToolName) => (args: unknown) =>
    on(op, () =>
      routed(
        executor,
        remote,
        row.id,
        { op, args: address.toWire(args), parse: address.fromWire },
        () => tools[op](args),
      ),
    );
  const callerSpawn = (command: string, options: SpawnOptions) =>
    onCallerSide(remote, "spawn", async () => keep(await spawn(remote, command, options, now)));
  return {
    tools: {
      exec_command: tool("exec_command"),
      write_stdin: tool("write_stdin"),
      wait_for_command: tool("wait_for_command"),
      kill_terminal: tool("kill_terminal"),
    },
    /** The caller-side tools, for an op that already decided where it runs. */
    callerTools: tools,
    spawn: (command: string, options: SpawnOptions = {}) =>
      on("spawn", async () => {
        if (!executor.serves(row.id)) return callerSpawn(command, options);
        try {
          const started = await spawnRecorded(
            recorded,
            featuresOf(executor, row),
            command,
            options,
            now,
          );
          return started.handle;
        } catch (error) {
          if (!isNoBun(error)) throw error;
          executor.markWithoutBun(row.id);
          return callerSpawn(command, options);
        }
      }),
  };
};
