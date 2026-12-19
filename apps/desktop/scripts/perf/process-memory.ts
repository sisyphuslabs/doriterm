/**
 * Resident memory of the app (design 3.6: total RSS of every Electron process, no number existed): the app's own
 * process tree split into its Electron processes and the doriface-host child, plus the hc core and everything under it
 * (the shells; on Windows ConPTY's OpenConsole and conhost), which outlives the app. Windows reads the working set and
 * the private bytes of each process; Linux reads RSS (private bytes are not read there).
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

interface ProcessIds {
  readonly pid: number;
  readonly ppid: number;
}

interface Proc extends ProcessIds {
  readonly name: string;
  readonly rssMB: number;
  readonly privateMB: number | null;
}

export interface MemoryGroup {
  readonly processes: number;
  readonly rssMB: number;
  readonly privateMB: number | null;
}

export interface Memory {
  readonly electron: MemoryGroup;
  readonly host: MemoryGroup;
  readonly core: MemoryGroup;
  readonly byType: Readonly<Record<string, number>>;
}

const MB = 1024 * 1024;

function windowsProcesses(): Proc[] {
  const script =
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount,CommandLine | ConvertTo-Json -Compress";
  const rows = JSON.parse(
    execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { maxBuffer: 64 * MB }).toString(),
  ) as Record<string, unknown>[];
  return rows.map((row) => ({
    pid: Number(row["ProcessId"]),
    ppid: Number(row["ParentProcessId"]),
    name: `${String(row["Name"])} ${String(row["CommandLine"] ?? "")}`,
    rssMB: Number(row["WorkingSetSize"]) / MB,
    privateMB: Number(row["PrivatePageCount"]) / MB,
  }));
}

// Even a two-column WMI query via PowerShell can outlast the cleanup test on Windows arm64 (#4411).
// Run the ancestry query directly in Windows Script Host. Keep the full memory census out of quit.
function windowsProcessIds(): ProcessIds[] {
  const script = fileURLToPath(new URL("./process-ids.wsf", import.meta.url));
  const output = execFileSync("cscript.exe", ["//NoLogo", script], { encoding: "utf8" });
  return output
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const ids = /^(\d+) (\d+)$/.exec(line);
      if (ids === null) throw new Error("Invalid process tree snapshot");
      return { pid: Number(ids[1]), ppid: Number(ids[2]) };
    });
}

function linuxProcesses(): Proc[] {
  return execFileSync("ps", ["-eo", "pid=,ppid=,rss=,args="])
    .toString()
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [pid = "0", ppid = "0", rss = "0", ...args] = line.trim().split(/\s+/);
      return { pid: Number(pid), ppid: Number(ppid), name: args.join(" "), rssMB: Number(rss) / 1024, privateMB: null };
    });
}

/**
 * `root` and every process under it, each once, never entering `stop`: Windows keeps a detached daemon's spawning
 * parent as its ParentProcessId, so the hc core can look like a child of the app.
 */
function tree<T extends ProcessIds>(all: readonly T[], root: number, stop: ReadonlySet<number> = new Set()): T[] {
  const found = all.filter((proc) => proc.pid === root && !stop.has(proc.pid));
  const seen = new Set(found.map((proc) => proc.pid));
  for (let at = 0; at < found.length; at += 1) {
    const parent = found[at]?.pid;
    for (const proc of all) {
      if (proc.ppid !== parent || seen.has(proc.pid) || stop.has(proc.pid)) continue;
      seen.add(proc.pid);
      found.push(proc);
    }
  }
  return found;
}

function group(procs: readonly Proc[]): MemoryGroup {
  const priv = procs.map((proc) => proc.privateMB);
  return {
    processes: procs.length,
    rssMB: procs.reduce((sum, proc) => sum + proc.rssMB, 0),
    privateMB: priv.includes(null) ? null : priv.reduce<number>((sum, value) => sum + (value ?? 0), 0),
  };
}

/** Every process under `root`, itself included, outside `keep`'s trees: what must be gone once the app has quit. */
export function treePids(root: number, keep: readonly number[] = []): number[] {
  const all = process.platform === "win32" ? windowsProcessIds() : linuxProcesses();
  return tree(all, root, new Set(keep.flatMap((pid) => tree(all, pid).map((proc) => proc.pid)))).map(
    (proc) => proc.pid,
  );
}

/**
 * Ends each of `pids`, which treePids listed with the processes to keep left out, and nothing else: taskkill's /T would
 * walk the tree again and end what was kept under them, the label's core and the shell its next launch restores (#3989).
 */
export function endProcesses(pids: readonly number[]): void {
  for (const pid of pids) {
    try {
      if (process.platform === "win32") execFileSync("taskkill", ["/F", "/PID", String(pid)], { stdio: "ignore" });
      else process.kill(pid, "SIGKILL");
    } catch {
      // That process had already exited.
    }
  }
}

/** How many processes of each image run on this machine, the most first: what a probe run leaves behind. */
export function census(top = 12): Record<string, number> {
  const all = process.platform === "win32" ? windowsProcesses() : linuxProcesses();
  const counts = new Map<string, number>();
  for (const proc of all) {
    const image = (proc.name.split(" ")[0] ?? "").split(/[\\/]/).at(-1) ?? "";
    counts.set(image, (counts.get(image) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].toSorted((a, b) => b[1] - a[1]).slice(0, top));
}

const HOST = /doriface-host/i;
/** relay-guard.ts's wrapper: between the app and its host only in a probe run, so it is counted in no group. */
const GUARD = /host-wrapper/i;
const TYPE = /--type=([\w-]+)/;

/** The app rooted at `appPid`, and the core with its holders (`corePids`, from core-rpc.ts) apart from it. */
export function memoryOf(appPid: number, corePids: readonly number[]): Memory {
  const all = process.platform === "win32" ? windowsProcesses() : linuxProcesses();
  const core = [...new Map(corePids.flatMap((pid) => tree(all, pid)).map((proc) => [proc.pid, proc])).values()];
  const app = tree(all, appPid, new Set(core.map((proc) => proc.pid)));
  const hostPids = new Set(
    app
      .filter((proc) => HOST.test(proc.name) || GUARD.test(proc.name))
      .flatMap((proc) => tree(all, proc.pid).map((p) => p.pid)),
  );
  const host = app.filter((proc) => hostPids.has(proc.pid) && !GUARD.test(proc.name));
  const electron = app.filter((proc) => !hostPids.has(proc.pid));
  const byType: Record<string, number> = {};
  for (const proc of electron) {
    const type = TYPE.exec(proc.name)?.[1] ?? "browser";
    byType[type] = (byType[type] ?? 0) + proc.rssMB;
  }
  return { electron: group(electron), host: group(host), core: group(core), byType };
}
