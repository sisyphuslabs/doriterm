// box.stats(): one shell call that prints `key=value` lines, the same keys on macOS and Linux, and
// the parse that turns them into numbers. Each probe is tested on its own (dash's `command -v`
// reads only its first name), and a tool that is absent prints no line rather than a zero.
import { DoritermError } from "./errors.ts";
import type { ExecResult } from "./machine.ts";

export type HostStats = {
  /** `uname -s`: Darwin, Linux. */
  readonly os: string;
  readonly cores: number;
  /** The one-minute load average, and that divided by the cores, to two places. */
  readonly load1: number;
  readonly loadPerCore: number;
  readonly memory: { readonly totalBytes: number; readonly availableBytes: number };
  /** The filesystem holding `/`. */
  readonly disk: { readonly totalBytes: number; readonly availableBytes: number };
  /** Running containers; undefined when docker is absent or its daemon did not answer. */
  readonly containers: number | undefined;
  readonly bun: string | undefined;
  /** The first line of `omo --version`. */
  readonly omo: string | undefined;
};

// macOS has no MemAvailable; free + inactive + speculative pages stand in for it, as Linux counts
// reclaimable cache as available.
export const STATS_SCRIPT = `os=$(uname -s); echo "os=$os"
if [ "$os" = Darwin ]; then
  echo "cores=$(sysctl -n hw.ncpu)"
  echo "load1=$(sysctl -n vm.loadavg | awk '{print $2}')"
  echo "memTotalKb=$(( $(sysctl -n hw.memsize) / 1024 ))"
  vm_stat | awk '/page size of/ {ps=$8} /^Pages (free|inactive|speculative)/ {gsub(/\\./,"",$NF); n+=$NF} END {printf "memAvailKb=%d\\n", n*ps/1024}'
else
  echo "cores=$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN)"
  echo "load1=$(cut -d' ' -f1 /proc/loadavg)"
  awk '/^MemTotal:/ {print "memTotalKb=" $2} /^MemAvailable:/ {print "memAvailKb=" $2}' /proc/meminfo
fi
df -Pk / | awk 'NR==2 {print "diskTotalKb=" $2; print "diskAvailKb=" $4}'
if command -v docker >/dev/null 2>&1 && ids=$(docker ps -q 2>/dev/null); then
  echo "containers=$(printf '%s\\n' "$ids" | grep -c .)"
fi
if command -v bun >/dev/null 2>&1; then echo "bun=$(bun --version)"; fi
if command -v omo >/dev/null 2>&1; then echo "omo=$(omo --version 2>/dev/null | head -n 1)"; fi
true`;

const failed = (machine: string, why: string): DoritermError =>
  new DoritermError(
    "bad_reply",
    `stats on ${machine}: ${why}`,
    "the message says what failed; check the machine's load and retry",
  );

export const parseStats = (machine: string, result: ExecResult): HostStats => {
  if (result.timedOut) throw failed(machine, "the script timed out");
  if (result.truncated || result.exitCode !== 0) {
    throw failed(machine, `the script failed (exit ${String(result.exitCode)}): ${result.stderr}`);
  }
  const facts = new Map(
    result.stdout.split("\n").flatMap((line): [string, string][] => {
      const at = line.indexOf("=");
      return at > 0 ? [[line.slice(0, at), line.slice(at + 1).trim()]] : [];
    }),
  );
  const number = (key: string): number => {
    const value = Number(facts.get(key) ?? Number.NaN);
    if (!Number.isFinite(value)) throw failed(machine, `no number for ${key}`);
    return value;
  };
  const kb = (key: string): number => number(key) * 1024;
  const optional = (key: string): string | undefined => {
    const value = facts.get(key);
    return value === undefined || value === "" ? undefined : value;
  };
  const cores = number("cores");
  const load1 = number("load1");
  return {
    os: optional("os") ?? "unknown",
    cores,
    load1,
    loadPerCore: Math.round((load1 / cores) * 100) / 100,
    memory: { totalBytes: kb("memTotalKb"), availableBytes: kb("memAvailKb") },
    disk: { totalBytes: kb("diskTotalKb"), availableBytes: kb("diskAvailKb") },
    containers: facts.has("containers") ? number("containers") : undefined,
    bun: optional("bun"),
    omo: optional("omo"),
  };
};
