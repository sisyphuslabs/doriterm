/** The processes one run started, on every system: found by their parents, never by a name alone. */
import { spawnSync } from "node:child_process";
import { WINDOWS } from "../perf/app-session.ts";
import { treePids } from "../perf/process-memory.ts";

const said = (command: string, args: readonly string[]): string =>
  spawnSync(command, args, { encoding: "utf8" }).stdout;

/** `root` and everything under it; `treePids` knows Windows and Linux. */
export function treeOf(root: number | undefined): readonly number[] {
  if (root === undefined) return [];
  if (process.platform !== "darwin") return treePids(root);
  const parents = said("ps", ["-axo", "pid=,ppid="])
    .trim()
    .split("\n")
    .map((row) => row.trim().split(/\s+/).map(Number));
  const found = new Set([root]);
  for (let before = 0; before !== found.size;) {
    before = found.size;
    for (const [pid, parent] of parents)
      if (pid !== undefined && parent !== undefined && found.has(parent)) found.add(pid);
  }
  return [...found];
}

/** The app's own host among `pids`. */
export function hostsAmong(pids: readonly number[]): readonly number[] {
  if (pids.length === 0) return [];
  const query = "Get-CimInstance Win32_Process -Filter \"Name='doriface-host.exe'\" | ForEach-Object { $_.ProcessId }";
  const listed = WINDOWS
    ? said("powershell", ["-NoProfile", "-Command", query])
    : said("ps", ["-o", "pid=,args=", "-p", pids.join(",")])
        .split("\n")
        .filter((row) => /doriface-host\s/.test(row))
        .join("\n");
  return [...listed.matchAll(/^\s*(\d+)/gm)].map(([, pid]) => Number(pid)).filter((pid) => pids.includes(pid));
}

export const runs = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/**
 * Ends a terminal's program so that the core counts it as lost and starts another. Death by a signal does that; Windows has
 * none, so there the core's holder is ended, the process that owns the terminal.
 */
export function loseProgram(pid: number): void {
  if (!WINDOWS) return void process.kill(pid, "SIGKILL");
  const about = said("powershell", [
    "-NoProfile",
    "-Command",
    `$p = (Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ParentProcessId; $h = Get-CimInstance Win32_Process -Filter "ProcessId=$p"; "$($h.ProcessId) $($h.Name) $($h.CommandLine)"`,
  ]).trim();
  const holder = /^(\d+) \S*(?:herdr-core|hc)\.exe .*\bhold\b/i.exec(about)?.[1];
  if (holder === undefined) throw new Error(`the terminal's program has no holder over it: ${about.slice(0, 200)}`);
  process.kill(Number(holder), "SIGKILL");
}
