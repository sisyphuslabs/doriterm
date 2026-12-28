import { DoritermError, hasCode } from "../errors.ts";
import { HubTransportError } from "./errors.ts";
import { policed } from "./policy-apply.ts";
import {
  HC_EXEC_CAP_SECONDS,
  must,
  onOf,
  quote,
  run,
  untilAborted,
  type Ran,
  type Remote,
} from "./remote.ts";
import { pauseFor, realSchedule } from "../schedule.ts";

export type ShellOptions = {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
};

/** What the canonical exec adds: bytes for the command's stdin. */
type RunShellOptions = ShellOptions & { readonly stdin?: string };

export type ShellInput = string | ({ readonly command: string } & ShellOptions);

export type ShellResult = {
  readonly signal: number | null;
  readonly stderr: string;
  readonly stdout: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly truncated: boolean;
  readonly durationMs: number;
};

const WAIT_SLICE_SECONDS = 170;
const TAIL_BYTES = 4 * 1024 * 1024;

const timedOut = (ms: number, hint = ""): Error => new Error(`timed out after ${ms} ms${hint}`);

const viaExec = async (
  remote: Remote,
  command: string,
  options: RunShellOptions,
): Promise<ShellResult> => {
  const seconds =
    options.timeoutMs === undefined
      ? HC_EXEC_CAP_SECONDS
      : Math.max(1, Math.ceil(options.timeoutMs / 1000));
  const ran = await run(remote, command, {
    cwd: options.cwd,
    env: options.env,
    stdin: options.stdin,
    timeoutSeconds: seconds,
  });
  return {
    signal: ran.signal ?? null,
    stderr: ran.stderr,
    stdout: ran.stdout,
    exitCode: ran.timedOut ? null : (ran.code ?? null),
    timedOut: ran.timedOut,
    truncated: ran.truncated,
    durationMs: ran.ms,
  };
};

type Run = { address: string | undefined; ended: boolean };

const FULL_WAIT_MS = 60_000;
const FULL_PAUSE_MS = 100;

/** Runs a script after the command was started: a core with no free exec slot is asked again. */
const outlast = async (remote: Remote, script: string): Promise<Ran> => {
  for (let waited = 0; ; waited += FULL_PAUSE_MS) {
    try {
      return await must(remote, script);
    } catch (error) {
      if (!hasCode(error, "exec_slots_full") || waited >= FULL_WAIT_MS) throw error;
    }
    await pauseFor(remote.schedule ?? realSchedule, FULL_PAUSE_MS);
  }
};

/** The command ran: a failure to hear how it went must not read as one to repeat. */
const afterItRan = (error: unknown): unknown =>
  error instanceof DoritermError && error.retryable
    ? new HubTransportError("result_failed", `the command ran, but ${error.message}`)
    : error;

const collect = async (
  remote: Remote,
  dir: string,
  durationMs: number,
  pastLimit = false,
): Promise<ShellResult> => {
  // A command ended at its limit may not have opened its files yet: what is missing is empty.
  const file = (name: string) => (pastLimit ? `touch ${quote(`${dir}/${name}`)}; ` : "");
  const [rc, out, err] = await Promise.all([
    outlast(remote, `cat ${quote(`${dir}/rc`)} 2>/dev/null || true`),
    outlast(
      remote,
      `${file("out")}wc -c <${quote(`${dir}/out`)}; tail -c ${TAIL_BYTES} ${quote(`${dir}/out`)}`,
    ),
    outlast(
      remote,
      `${file("err")}wc -c <${quote(`${dir}/err`)}; tail -c ${TAIL_BYTES} ${quote(`${dir}/err`)}`,
    ),
  ]);
  // Each file is told as its size on a line of its own, then its last bytes.
  const told = ({ stdout }: Ran) => {
    const end = stdout.indexOf("\n");
    return { cut: Number(stdout.slice(0, end).trim()) > TAIL_BYTES, text: stdout.slice(end + 1) };
  };
  const [printed, complained] = [told(out), told(err)];
  return {
    signal: null,
    stderr: complained.text,
    stdout: printed.text,
    exitCode: pastLimit || rc.stdout.trim() === "" ? null : Number(rc.stdout.trim()),
    timedOut: pastLimit,
    truncated: printed.cut || complained.cut,
    durationMs,
  };
};

// Every step runs even when an earlier one failed; the failures are returned in order.
const cleanUp = async (remote: Remote, dir: string, state: Run): Promise<readonly unknown[]> => {
  const problems: unknown[] = [];
  const attempt = async (step: () => Promise<unknown>): Promise<void> => {
    await step().catch((error: unknown) => {
      if (!hasCode(error, "not_found")) problems.push(error);
    });
  };
  const { address } = state;
  if (address !== undefined && !state.ended) {
    await attempt(() => remote.hc.terminal.kill({ terminal: address }));
  }
  const remove = address === undefined ? must : outlast;
  await attempt(() => remove(remote, `rm -rf ${quote(dir)}`));
  if (address !== undefined) await attempt(() => remote.hc.terminal.rm({ terminal: address }));
  return problems;
};

const viaTerminal = async (
  remote: Remote,
  command: string,
  options: RunShellOptions & { readonly timeoutMs: number },
  now: () => number,
): Promise<ShellResult> => {
  const started = now();
  const dir = (await must(remote, "mktemp -d")).stdout.trim();
  const state: Run = { address: undefined, ended: false };
  const attempt = async (): Promise<ShellResult> => {
    const input = quote(`${dir}/in`);
    await must(remote, `cat > ${input}`, { stdin: options.stdin ?? "" });
    const line = `sh -c ${quote(command)} <${input} >${quote(`${dir}/out`)} 2>${quote(`${dir}/err`)}; echo $? >${quote(`${dir}/rc`)}`;
    remote.signal?.throwIfAborted();
    const terminal = await remote.hc.terminal.run({
      line,
      ...onOf(remote),
      cwd: options.cwd,
      env: options.env,
      no_parent: true,
      no_notify: true,
    });
    state.address = terminal.address;
    for (;;) {
      const left = options.timeoutMs - (now() - started);
      if (left <= 0) {
        await remote.hc.terminal.kill({ terminal: terminal.address });
        state.ended = true;
        return collect(remote, dir, now() - started, true);
      }
      // A fanout deadline stops the wait here; the cleanup below then ends the command.
      const waited = await untilAborted(
        remote.signal,
        remote.hc.terminal.wait({
          terminal: terminal.address,
          timeout: Math.max(1, Math.min(WAIT_SLICE_SECONDS, Math.ceil(left / 1000))),
        }),
      );
      if (waited.ended) break;
    }
    state.ended = true;
    return collect(remote, dir, now() - started);
  };
  const outcome = await attempt().then(
    (result) => ({ ok: true, result }) as const,
    (error: unknown) => ({ ok: false, error }) as const,
  );
  const problems = await cleanUp(remote, dir, state);
  const [problem] = outcome.ok ? problems : [outcome.error];
  if (problem !== undefined) throw state.address === undefined ? problem : afterItRan(problem);
  if (!outcome.ok) throw outcome.error;
  return outcome.result;
};

/** Runs the command to its end or its time limit; a command past its limit is `timedOut`. */
export const runShell = async (
  remote: Remote,
  input: ShellInput,
  given: RunShellOptions = {},
  now: () => number = Date.now,
): Promise<ShellResult> => {
  const { command, ...inline } = typeof input === "string" ? { command: input } : input;
  const asked = { ...inline, ...given };
  if (
    asked.timeoutMs !== undefined &&
    (!Number.isSafeInteger(asked.timeoutMs) || asked.timeoutMs < 1)
  ) {
    throw new Error(`timeoutMs must be a positive whole number (got ${asked.timeoutMs})`);
  }
  const job = await policed(remote, { command, env: asked.env, timeoutMs: asked.timeoutMs });
  const options: RunShellOptions = {
    ...(asked.cwd === undefined ? {} : { cwd: asked.cwd }),
    ...(asked.stdin === undefined ? {} : { stdin: asked.stdin }),
    ...(job.env === undefined ? {} : { env: job.env }),
    ...(job.timeoutMs === undefined ? {} : { timeoutMs: job.timeoutMs }),
  };
  const { timeoutMs } = options;
  return timeoutMs !== undefined && timeoutMs > HC_EXEC_CAP_SECONDS * 1000
    ? viaTerminal(remote, job.command, { ...options, timeoutMs }, now)
    : viaExec(remote, job.command, options);
};

/** What invoke("shell") answers: as bunshin's, a run past its time limit is an error. */
export const shellAnswer = (ran: ShellResult, timeoutMs: number | undefined): ShellResult => {
  if (!ran.timedOut) return ran;
  throw timeoutMs === undefined
    ? timedOut(
        ran.durationMs,
        `: hc ends an untimed shell at ${HC_EXEC_CAP_SECONDS} s; pass timeoutMs above ${HC_EXEC_CAP_SECONDS * 1000} to run it in a terminal, or use spawn()`,
      )
    : timedOut(ran.durationMs);
};
