// `exec` of a herdr-bunshin machine in the unified dialect (#24, section 4): bunshin's shell op on
// the wire, with the canonical options and result. A run past its time limit is a result with
// `timedOut: true`, as on a Doriterm machine, never an error.
import {
  EXEC_INSTEAD,
  EXEC_OPTIONS,
  type ExecOptions,
  type ExecResult,
} from "../dialect/box-names.ts";
import { checkOptions } from "../dialect/refusals.ts";
import { fail } from "./errors.ts";
import { quote } from "./remote.ts";
import type { ShellResult } from "./shell.ts";

export type { ExecOptions, ExecResult } from "../dialect/box-names.ts";

/** An argv as one shell line that runs exactly that argv: every word single-quoted. */
export const commandLine = (command: string | readonly string[]): string =>
  typeof command === "string" ? command : command.map(quote).join(" ");

/** The shell op's input for an exec, after its options are checked. */
export const shellRequest = (command: string | readonly string[], options: ExecOptions = {}) => {
  checkOptions(fail, "exec", options, EXEC_OPTIONS, EXEC_INSTEAD);
  const seconds = options.timeoutSeconds;
  if (seconds !== undefined && !(Number.isFinite(seconds) && seconds > 0)) {
    throw fail(
      "usage",
      "bad_options",
      `timeoutSeconds must be above 0 (got ${seconds})`,
      "pass a number of seconds above 0, or leave it out for the default",
    );
  }
  if (typeof command !== "string" && command.length === 0) {
    throw fail("usage", "bad_command", "exec got an empty argv", "pass [program, ...args]");
  }
  return {
    command: commandLine(command),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(seconds === undefined ? {} : { timeoutMs: Math.ceil(seconds * 1000) }),
  };
};

export const execResultOf = (ran: ShellResult): ExecResult => ({
  exitCode: ran.exitCode ?? undefined,
  signal: ran.signal ?? undefined,
  stdout: ran.stdout,
  stderr: ran.stderr,
  timedOut: ran.timedOut,
  truncated: ran.truncated,
  elapsedMs: ran.durationMs,
});

const TIMED_OUT = /timed out after (\d+) ms/;

const timedOutIn = (error: unknown): number | undefined => {
  for (let at: unknown = error; at instanceof Error; at = at.cause) {
    const hit = TIMED_OUT.exec(at.message);
    if (hit !== null) return Number(hit[1]);
  }
  return undefined;
};

/** An executor that ends a run at its limit answers with an error; exec answers with a result. */
export const timeoutAsResult = (error: unknown): ExecResult => {
  const elapsedMs = timedOutIn(error);
  if (elapsedMs === undefined) throw error;
  return {
    exitCode: undefined,
    signal: undefined,
    stdout: "",
    stderr: "",
    timedOut: true,
    truncated: false,
    elapsedMs,
  };
};
