// A Doriterm machine handle in the unified dialect (#24, section 4): exec, spawn, files, plus its
// own stats and terminals. Frequent wrong guesses throw with the call to make.
import {
  BOX_NAMESPACE_GUESSES,
  boxGuesses,
  EXEC_INSTEAD,
  EXEC_OPTIONS,
  FILES_GUESSES,
  type ExecOptions as SharedExecOptions,
  type ExecResult,
} from "./dialect/box-names.ts";
import { checkOptions, defineGuesses } from "./dialect/refusals.ts";
import { fail } from "./errors.ts";
import { parseStats, STATS_SCRIPT, type HostStats } from "./host-stats.ts";
import { fileCalls, type Files } from "./machine-files.ts";
import { gitCalls, type Git } from "./machine-git.ts";
import { compact, count, flag, fromBase64, rawOf, text, toBase64 } from "./json.ts";
import { LOCAL, onOf, type Rpc } from "./rpc.ts";
import { terminalHandle, type TerminalHandle } from "./terminal-handle.ts";
import {
  getTerminal,
  listTerminals,
  runTerminal,
  SPAWN_OPTIONS,
  type ListOptions,
  type RunOptions,
  type Terminal,
} from "./terminals.ts";

export type { ExecResult } from "./dialect/box-names.ts";
export type {
  Edit,
  FileEntry,
  FileWritten,
  Files,
  Globbed,
  GrepMatch,
  Grepped,
  LineRange,
  SearchOptions,
} from "./machine-files.ts";

export type ExecOptions = SharedExecOptions & {
  /** Aborting it hangs up on hc, which ends the command. */
  readonly signal?: AbortSignal;
};
export type SpawnOptions = Omit<RunOptions, "on">;
/** What box.terminals takes: terminals.list's options but the machine, which the handle names. */
export type MachineListOptions = Omit<ListOptions, "on">;

/** Directly callable (`box.terminals(options)`) and symmetric with `dt.terminals` (`.list`, `.get`). */
export type MachineTerminals = {
  (options?: MachineListOptions): Promise<readonly Terminal[]>;
  readonly list: (options?: MachineListOptions) => Promise<readonly Terminal[]>;
  readonly get: (id: string) => Promise<Terminal>;
};

export type Machine = {
  readonly name: string;
  readonly local: boolean;
  /** A string is run by the machine's shell; an array is argv and no shell reads it. */
  exec(command: string | readonly string[], options?: ExecOptions): Promise<ExecResult>;
  /** Starts the command in a terminal and returns its handle at once. */
  spawn(command: string | readonly string[], options?: SpawnOptions): Promise<TerminalHandle>;
  readonly files: Files;
  /** Git on this machine's folders: status, diff, stage, discard, commit, checkout, worktrees. */
  readonly git: Git;
  stats(): Promise<HostStats>;
  readonly terminals: MachineTerminals;
};

const execResult = (value: unknown): ExecResult => {
  const raw = rawOf(value);
  return {
    exitCode: count(raw, "code"),
    signal: count(raw, "signal"),
    stdout: fromBase64(text(raw, "stdout") ?? ""),
    stderr: fromBase64(text(raw, "stderr") ?? ""),
    timedOut: flag(raw, "timed_out"),
    truncated: flag(raw, "truncated"),
    elapsedMs: count(raw, "ms") ?? 0,
  };
};

const CAN = "exec, spawn, files.*, stats, terminals";

const MACHINE_TERMINALS_INSTEAD: Readonly<Record<string, string>> = {
  on: "this handle already names its machine",
  machine: "this handle already names its machine",
  host: "this handle already names its machine",
};

const addressOn = (machine: string, local: boolean, id: string): string => {
  const slash = id.indexOf("/");
  if (slash === -1) return local ? id : `${machine}/${id}`;
  const target = id.slice(0, slash);
  if (target !== machine) {
    throw fail(
      "usage",
      "invalid_params",
      `box.terminals.get: ${id} is on ${target}, not ${machine}`,
      `use dt.terminals.get(${JSON.stringify(id)}) or a terminal on ${machine}`,
    );
  }
  return id;
};

export const machineFor = (rpc: Rpc, name: string, caller?: string): Machine => {
  const on = onOf(name);
  const local = name === LOCAL;
  const run = async (command: string | readonly string[], options: ExecOptions = {}) => {
    checkOptions(fail, "exec", options, [...EXEC_OPTIONS, "signal"], EXEC_INSTEAD);
    const what = typeof command === "string" ? { line: command } : { argv: [...command] };
    return execResult(
      await rpc(
        "machine.exec",
        compact({
          ...what,
          ...on,
          cwd: options.cwd,
          env: options.env,
          input: options.stdin === undefined ? undefined : toBase64(options.stdin),
          timeout: options.timeoutSeconds,
        }),
        options.signal,
      ),
    );
  };
  const files = defineGuesses(fileCalls(rpc, on), "box.files", FILES_GUESSES, fail);
  const listOnMachine = async (options: MachineListOptions = {}) => {
    checkOptions(fail, "box.terminals", options, ["all", "labels"], MACHINE_TERMINALS_INSTEAD);
    return listTerminals(rpc, { ...options, on: name });
  };
  const terminals: MachineTerminals = Object.assign(listOnMachine, {
    list: listOnMachine,
    get: async (id: string) => getTerminal(rpc, addressOn(name, local, id)),
  });
  const handle: Machine = {
    name,
    local,
    exec: run,
    spawn: async (command, options = {}) => {
      checkOptions(fail, "spawn", options, SPAWN_OPTIONS);
      const at = local ? options : { ...options, on: name };
      const started = await runTerminal(rpc, command, at, caller);
      return terminalHandle(rpc, started.address, caller);
    },
    files,
    git: gitCalls(rpc, on, caller),
    stats: async () => parseStats(name, await run(STATS_SCRIPT, { timeoutSeconds: 30 })),
    terminals,
  };
  return defineGuesses(handle, "box", boxGuesses(CAN), fail, BOX_NAMESPACE_GUESSES);
};
