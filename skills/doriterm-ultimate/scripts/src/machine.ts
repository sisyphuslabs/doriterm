// A Doriterm machine handle in the unified dialect (#24, section 4): exec, spawn, files, plus its
// own stats and terminals. Frequent wrong guesses throw with the call to make.
import {
  BOX_NAMESPACE_GUESSES,
  boxGuesses,
  EXEC_INSTEAD,
  EXEC_OPTIONS,
  FILES_GUESSES,
  type ExecOptions,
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
  listTerminals,
  runTerminal,
  SPAWN_OPTIONS,
  type ListOptions,
  type RunOptions,
  type Terminal,
} from "./terminals.ts";

export type { ExecOptions, ExecResult } from "./dialect/box-names.ts";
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

export type SpawnOptions = Omit<RunOptions, "on">;
/** What box.terminals takes: terminals.list's options but the machine, which the handle names. */
export type MachineListOptions = Omit<ListOptions, "on">;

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
  readonly terminals: (options?: MachineListOptions) => Promise<readonly Terminal[]>;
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

export const machineFor = (rpc: Rpc, name: string, caller?: string): Machine => {
  const on = onOf(name);
  const local = name === LOCAL;
  const run = async (command: string | readonly string[], options: ExecOptions = {}) => {
    checkOptions(fail, "exec", options, EXEC_OPTIONS, EXEC_INSTEAD);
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
      ),
    );
  };
  const files = defineGuesses(fileCalls(rpc, on), "box.files", FILES_GUESSES, fail);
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
    terminals: defineGuesses(
      async (options: MachineListOptions = {}) => {
        checkOptions(fail, "box.terminals", options, ["all", "labels"]);
        return listTerminals(rpc, { ...options, on: name });
      },
      "box.terminals",
      { list: { hint: "box.terminals is the call: await box.terminals({ all, labels })" } },
      fail,
    ),
  };
  return defineGuesses(handle, "box", boxGuesses(CAN), fail, BOX_NAMESPACE_GUESSES);
};
