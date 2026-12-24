import { readFileSync } from "node:fs";

/** What the check reads of this process; tests pass their own. */
export interface ServiceStart {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly pid: number;
  readonly ppid: number;
  /** The program name of a process, read only where systemd does not say which process it started. */
  readonly commandOf: (pid: number) => string;
}

const thisProcess = (): ServiceStart => ({
  platform: process.platform,
  env: process.env,
  pid: process.pid,
  ppid: process.ppid,
  commandOf: (pid) => readFileSync(`/proc/${pid}/comm`, "utf8").trim(),
});

const UNREADABLE: ReadonlySet<unknown> = new Set(["ENOENT", "ESRCH", "EACCES", "EPERM"]);

/** Whether systemd is `pid`. A parent outside this PID namespace, hidden or just gone has no name to read: it is not. */
function isSystemd(pid: number, commandOf: ServiceStart["commandOf"]): boolean {
  try {
    return commandOf(pid) === "systemd";
  } catch (error) {
    if (error instanceof Error && "code" in error && UNREADABLE.has(error.code)) return false;
    throw error;
  }
}

/**
 * Whether this machine's service manager started this very process, as the service docs/install.md sets up does. Their
 * variables reach every process a service goes on to start, a shell in a terminal included, so each is checked against
 * the process it was set for: systemd names its pid (from version 248 on; before, its parent is systemd itself), and
 * launchd is the parent, pid 1, of the jobs it starts. launchd is also the parent of a program whose terminal has gone:
 * macOS names its service "0".
 */
export function startedByService({ platform, env, pid, ppid, commandOf }: ServiceStart = thisProcess()): boolean {
  if (platform === "darwin") return ppid === 1 && !["", "0"].includes(env["XPC_SERVICE_NAME"] ?? "");
  if (platform !== "linux") return false;
  const started = env["SYSTEMD_EXEC_PID"];
  if (started !== undefined) return started === String(pid);
  return (env["INVOCATION_ID"] ?? "") !== "" && isSystemd(ppid, commandOf);
}
