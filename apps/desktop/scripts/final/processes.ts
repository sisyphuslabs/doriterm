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

/** Each with its number and what the system says it does; T is stopped. */
export const statesOf = (pids: readonly number[]): string =>
  pids.length === 0 || WINDOWS
    ? pids.join(", ") || "none"
    : said("ps", ["-o", "pid=,stat=", "-p", pids.join(",")])
        .trim()
        .replaceAll(/\s*\n\s*/g, ", ");

export const runs = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** Every process whose command names `folder`: what a run left alive that worked in it. */
export function workingIn(folder: string): readonly number[] {
  const query = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }';
  const listed = WINDOWS ? said("powershell", ["-NoProfile", "-Command", query]) : said("ps", ["-axo", "pid=,args="]);
  return listed
    .split("\n")
    .filter((row) => row.includes(folder))
    .map((row) => Number.parseInt(row, 10))
    .filter((pid) => pid !== process.pid && runs(pid));
}
