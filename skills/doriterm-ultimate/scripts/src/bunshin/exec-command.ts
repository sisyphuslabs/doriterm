import { kindFor, NEXT_STEP } from "../dialect/kinds.ts";
import { BunshinError } from "./errors.ts";
import { isRaw, type Raw } from "../json.ts";
import { policed } from "./policy-apply.ts";
import {
  HC_EXEC_CAP_SECONDS,
  pathArg,
  run,
  withoutPolicy,
  type Ran,
  type Remote,
} from "./remote.ts";
import { shell } from "./shell.ts";

// bunshin's exec.command (machine-sdk handlers-terminal.ts runExecCommand) and its error class.
export class TerminalInvokeError extends BunshinError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    const kind = kindFor(code, {});
    super(kind, code, message, { hint: NEXT_STEP[kind], cause: options?.cause });
    this.name = "TerminalInvokeError";
  }
}

export type ExecStatus =
  | { readonly kind: "exited"; readonly exitCode: number }
  | { readonly kind: "timed_out" };

export type ExecResult = {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: ExecStatus;
  readonly durationMs: number;
  readonly cwd: string;
};

const HC_CAP_MS = HC_EXEC_CAP_SECONDS * 1000;
const SIGNAL_BASE = 128;

const malformed = (message: string): TerminalInvokeError =>
  new TerminalInvokeError("malformed_input", message);

const optionalString = (args: Raw, key: string): string | undefined => {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw malformed(`${key} must be a string`);
  return value;
};

const envOf = (args: Raw): Readonly<Record<string, string>> | undefined => {
  const value = args["env"];
  if (value === undefined) return undefined;
  if (!isRaw(value)) throw malformed("env must be a string record");
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (typeof entry !== "string") throw malformed(`env.${key} must be a string`);
      return [key, entry];
    }),
  );
};

const timeoutOf = (args: Raw): number | undefined => {
  const value = args["timeoutMs"];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw malformed("timeoutMs must be a non-negative safe integer");
  }
  if (value === 0)
    throw new TerminalInvokeError("invalid_timeout", "timeoutMs must be greater than zero");
  return value;
};

// bunshin checks the folder exists and answers it as given; without one, the agent's own folder.
const cwdOf = async (remote: Remote, given: string | undefined): Promise<string> => {
  const ran = await run(remote, given === undefined ? "pwd" : `[ -d ${pathArg(given)} ]`);
  if (ran.code !== 0) throw new TerminalInvokeError("invalid_cwd", `invalid cwd: ${given ?? "."}`);
  return given ?? ran.stdout.trim();
};

const exitCodeOf = (ran: Ran): number =>
  ran.code ?? (ran.signal === undefined ? -1 : SIGNAL_BASE + ran.signal);

type Job = {
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>> | undefined;
  readonly timeoutMs: number | undefined;
};

const viaExec = async (remote: Remote, job: Job) => {
  const ran = await run(remote, job.command, {
    cwd: job.cwd,
    env: job.env,
    timeoutSeconds:
      job.timeoutMs === undefined ? HC_EXEC_CAP_SECONDS : Math.ceil(job.timeoutMs / 1000),
  });
  if (ran.timedOut && job.timeoutMs === undefined) {
    throw new Error(
      `hc ends a command at ${HC_EXEC_CAP_SECONDS} s; pass timeoutMs above ${HC_CAP_MS} to run it longer`,
    );
  }
  const status: ExecStatus = ran.timedOut
    ? { kind: "timed_out" }
    : { kind: "exited", exitCode: exitCodeOf(ran) };
  return { stdout: ran.stdout, stderr: ran.stderr, status };
};

// Past hc's cap the command runs in a terminal (shell.ts), which keeps no output once its budget
// passes: that timeout answers with empty stdout and stderr.
const viaTerminal = async (remote: Remote, job: Job, timeoutMs: number, now: () => number) => {
  try {
    const done = await shell(
      remote,
      job.command,
      { cwd: job.cwd, ...(job.env === undefined ? {} : { env: job.env }), timeoutMs },
      now,
    );
    const status: ExecStatus = { kind: "exited", exitCode: done.exitCode ?? -1 };
    return { stdout: done.stdout, stderr: done.stderr, status };
  } catch (error) {
    if (error instanceof Error && /^timed out after \d+ ms$/.test(error.message)) {
      return { stdout: "", stderr: "", status: { kind: "timed_out" } } as const;
    }
    throw error;
  }
};

export const execCommand = async (
  remote: Remote,
  args: Raw,
  now: () => number,
): Promise<ExecResult> => {
  const command = optionalString(args, "command");
  if (command === undefined) throw malformed("command must be a string");
  if (command.trim().length === 0) {
    throw new TerminalInvokeError("empty_command", "command must not be empty");
  }
  const cwd = await cwdOf(remote, optionalString(args, "cwd"));
  const under = await policed(remote, { command, env: envOf(args), timeoutMs: timeoutOf(args) });
  const job = { command: under.command, cwd, env: under.env, timeoutMs: under.timeoutMs };
  const started = now();
  try {
    const done =
      job.timeoutMs !== undefined && job.timeoutMs > HC_CAP_MS
        ? await viaTerminal(withoutPolicy(remote), job, job.timeoutMs, now)
        : await viaExec(remote, job);
    return { ...done, durationMs: Math.max(0, Math.floor(now() - started)), cwd };
  } catch (error) {
    throw new TerminalInvokeError(
      "io_error",
      error instanceof Error ? error.message : String(error),
      {
        cause: error,
      },
    );
  }
};
