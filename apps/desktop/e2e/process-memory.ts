import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

/** One process of a launched app, with its resident memory (and proportional share, where the OS reports one). */
export interface ProcessMemory {
  readonly pid: number;
  readonly ppid: number;
  readonly name: string;
  readonly rssKiB: number;
  readonly pssKiB: number | undefined;
}

const field = (text: string, name: string): number | undefined => {
  const match = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(text);
  return match?.[1] === undefined ? undefined : Number(match[1]);
};

const readOr = (path: string): string => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    // The process exited between the listing and the read.
    return "";
  }
};

function linuxProcesses(): ProcessMemory[] {
  return readdirSync("/proc")
    .filter((entry) => /^\d+$/.test(entry))
    .flatMap((entry) => {
      const stat = readOr(`/proc/${entry}/stat`);
      // comm is in parentheses and may hold spaces: the fields after it start past the last ')'.
      const close = stat.lastIndexOf(")");
      if (close < 0) return [];
      const rest = stat.slice(close + 2).split(" ");
      const rss = field(readOr(`/proc/${entry}/status`), "VmRSS");
      if (rss === undefined) return [];
      return [
        {
          pid: Number(entry),
          ppid: Number(rest[1]),
          name: stat.slice(stat.indexOf("(") + 1, close),
          rssKiB: rss,
          pssKiB: field(readOr(`/proc/${entry}/smaps_rollup`), "Pss"),
        },
      ];
    });
}

function psProcesses(): ProcessMemory[] {
  return execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,comm="], { encoding: "utf8" })
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (match === null) return [];
      const [, pid, ppid, rss, name] = match;
      return [{ pid: Number(pid), ppid: Number(ppid), name: name ?? "", rssKiB: Number(rss), pssKiB: undefined }];
    });
}

function windowsProcesses(): ProcessMemory[] {
  const json = execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize | ConvertTo-Json -Compress",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const rows: unknown = JSON.parse(json);
  if (!Array.isArray(rows)) return [];
  return rows.map((row: unknown) => ({
    pid: Number(Reflect.get(Object(row), "ProcessId")),
    ppid: Number(Reflect.get(Object(row), "ParentProcessId")),
    name: String(Reflect.get(Object(row), "Name")),
    rssKiB: Math.round(Number(Reflect.get(Object(row), "WorkingSetSize")) / 1024),
    pssKiB: undefined,
  }));
}

/** The process `root` and every process under it, as the OS lists them now. */
export function processTree(root: number): ProcessMemory[] {
  const all =
    process.platform === "linux" ? linuxProcesses() : process.platform === "win32" ? windowsProcesses() : psProcesses();
  const tree = new Set([root]);
  for (let grew = true; grew;) {
    grew = false;
    for (const entry of all) {
      if (tree.has(entry.ppid) && !tree.has(entry.pid)) {
        tree.add(entry.pid);
        grew = true;
      }
    }
  }
  return all.filter((entry) => tree.has(entry.pid));
}

/** The host and herdr-core are the app's children but not Electron's; they are counted apart. */
// Matched on the last path part: macOS ps prints `comm` as the executable's whole path.
const notElectron = /(?:^|[/\\])(?:doriface-host[^/\\]*|(?:hc|herdr-core|bun)(?:\.exe)?)$/i;

export interface TreeMemory {
  readonly electronRssKiB: number;
  readonly electronPssKiB: number | undefined;
  readonly electronProcesses: number;
  readonly otherRssKiB: number;
  readonly processes: readonly ProcessMemory[];
}

export function treeMemory(processes: readonly ProcessMemory[]): TreeMemory {
  const electron = processes.filter((entry) => !notElectron.test(entry.name));
  const others = processes.filter((entry) => notElectron.test(entry.name));
  const pss = electron.every((entry) => entry.pssKiB !== undefined)
    ? electron.reduce((sum, entry) => sum + (entry.pssKiB ?? 0), 0)
    : undefined;
  return {
    electronRssKiB: electron.reduce((sum, entry) => sum + entry.rssKiB, 0),
    electronPssKiB: pss,
    electronProcesses: electron.length,
    otherRssKiB: others.reduce((sum, entry) => sum + entry.rssKiB, 0),
    processes,
  };
}
