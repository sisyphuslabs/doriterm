import type { Schedule } from "../schedule.ts";
import type { Hc } from "../hc/client.ts";
import type { RunScript } from "../dialect/search.ts";
import type { DevicePolicy } from "./policy.ts";

export type Remote = {
  readonly hc: Hc;
  readonly on: string | undefined;
  readonly alias: string;
  /** Set on the machine a fanout callback receives: its target's abort signal. */
  readonly signal?: AbortSignal;
  /** The device policy a command on this machine runs under: read live by the executor, a snapshot on the caller side. */
  readonly policy?: () => Promise<DevicePolicy>;
  /** Waits for a retry; real timers by default. */
  readonly schedule?: Schedule;
  /** Set by `withToken`: every executor call carries it, and no call runs on the caller side. */
  readonly capabilityToken?: string;
};

/** The same machine with no policy to apply: for a command the policy was already applied to. */
export const withoutPolicy = (remote: Remote): Remote => ({
  hc: remote.hc,
  on: remote.on,
  alias: remote.alias,
  ...(remote.signal === undefined ? {} : { signal: remote.signal }),
});

export type RunOptions = {
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly stdin?: string | Uint8Array | undefined;
  readonly timeoutSeconds?: number | undefined;
};

export type Ran = {
  readonly code: number | undefined;
  readonly signal: number | undefined;
  readonly bytes: Uint8Array;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly truncated: boolean;
  readonly ms: number;
};

export const HC_EXEC_CAP_SECONDS = 600;

export { pathArg, quote } from "../dialect/shell-words.ts";

export const onOf = (remote: Remote): { readonly on?: string } =>
  remote.on === undefined ? {} : { on: remote.on };

const decoded = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, "base64"));

export const run = async (
  remote: Remote,
  script: string,
  options: RunOptions = {},
): Promise<Ran> => {
  const reply = await remote.hc.machine.exec({
    line: script,
    ...onOf(remote),
    cwd: options.cwd,
    env: options.env,
    input: options.stdin === undefined ? undefined : Buffer.from(options.stdin).toString("base64"),
    timeout: options.timeoutSeconds,
  });
  const bytes = decoded(reply.stdout);
  return {
    code: reply.code ?? undefined,
    signal: reply.signal ?? undefined,
    bytes,
    stdout: new TextDecoder().decode(bytes),
    stderr: new TextDecoder().decode(decoded(reply.stderr)),
    timedOut: reply.timed_out,
    truncated: reply.truncated,
    ms: reply.ms,
  };
};

/** The machine's scripts for the dialect's file searches, with hc's longest limit. */
export const scriptsOn =
  (remote: Remote): RunScript =>
  (script) =>
    run(remote, script, { timeoutSeconds: HC_EXEC_CAP_SECONDS });

export const must = async (
  remote: Remote,
  script: string,
  options: RunOptions = {},
): Promise<Ran> => {
  const ran = await run(remote, script, options);
  if (ran.code !== 0) {
    const said = ran.stderr.trim().split("\n").at(-1) ?? "";
    throw new Error(said === "" ? `remote command exited ${ran.code ?? "by signal"}` : said);
  }
  return ran;
};

export const abortReason = (signal: AbortSignal): unknown =>
  signal.reason instanceof Error
    ? signal.reason
    : new DOMException("the operation was aborted", "AbortError");

/** `work`, or a rejection with the signal's reason as soon as it aborts. The work is not interrupted. */
export const untilAborted = <T>(signal: AbortSignal | undefined, work: Promise<T>): Promise<T> => {
  if (signal === undefined) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(abortReason(signal));
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
};
