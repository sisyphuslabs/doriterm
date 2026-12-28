/**
 * The soak's results side by side, as Markdown: one column per client, from the soak-result-*.json files in `dir`.
 * Credit stalls come from the page's own result file (page to host) and, when `hosts` names the directory of the
 * hosts' stall lines, from each host's log (host to page).
 *
 *   bun soak/report.ts <dir> [host-stalls-dir]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

interface Stats {
  readonly count: number;
  readonly p50: number | null;
  readonly p95: number | null;
  readonly p99: number | null;
  readonly max: number | null;
  readonly lost: number;
}

interface Stalls {
  readonly count: number;
  readonly totalMs: number;
  readonly longestMs: number;
}

interface Result {
  readonly client: string;
  readonly userAgent: string;
  readonly minutes: number;
  readonly echo: Stats;
  readonly stalls?: {
    readonly pageToHost?: Stalls;
  };
  readonly eraseFailures: number;
  readonly drops?: readonly {
    readonly listEmpty: boolean;
    readonly waiting: boolean;
    readonly recoverMs: number | null;
  }[];
  readonly bursts: Stats & { readonly lines: number };
  readonly sockets: {
    readonly closes: readonly { readonly kind: string; readonly code?: number; readonly atS: number }[];
  };
  readonly reconnects: number;
  readonly pageErrors: readonly string[];
  readonly consoleErrors: { readonly count: number };
}

interface Entry {
  readonly key: string;
  readonly result: Result;
  readonly hostToPage: Stalls | undefined;
}

const dir = process.argv[2];
if (dir === undefined) throw new Error("usage: report.ts <dir> [host-stalls-dir]");
const hosts = process.argv[3];

const HOST_STALL_LINE = /credit stalls: count=(\d+) total_ms=(\d+(?:\.\d+)?) longest_ms=(\d+(?:\.\d+)?)/g;

/** One host's stall lines for a client, summed: what its sessions held back toward the page. A host without a line had none. */
function readHostStalls(key: string): Stalls | undefined {
  if (hosts === undefined) return undefined;
  const path = join(hosts, `${key}.txt`);
  if (!existsSync(path)) return undefined;
  let count = 0;
  let totalMs = 0;
  let longestMs = 0;
  for (const match of readFileSync(path, "utf8").matchAll(HOST_STALL_LINE)) {
    count += Number(match[1]);
    totalMs += Number(match[2]);
    longestMs = Math.max(longestMs, Number(match[3]));
  }
  return { count, totalMs: Math.round(totalMs * 10) / 10, longestMs };
}

const entries: Entry[] = readdirSync(dir).flatMap((name) => {
  const match = /^soak-result-(.*)\.json$/.exec(name);
  if (match?.[1] === undefined) return [];
  const key = match[1];
  const result = JSON.parse(readFileSync(join(dir, name), "utf8")) as Result;
  return [{ key, result, hostToPage: readHostStalls(key) }];
});

const ms = (value: number | null): string => (value === null ? "-" : `${value} ms`);
const stallMs = (value: number | undefined): string => (value === undefined ? "-" : `${value} ms`);
const stallCount = (value: number | undefined): string => (value === undefined ? "-" : String(value));
const pageToHost = (entry: Entry): Stalls | undefined => entry.result.stalls?.pageToHost;
const closes = (result: Result): string =>
  result.sockets.closes.length === 0
    ? "none"
    : result.sockets.closes.map(({ kind, code, atS }) => `${code ?? "?"} on ${kind} at ${atS} s`).join("; ");
const rows: [string, (entry: Entry) => string][] = [
  ["Minutes", ({ result: r }) => String(r.minutes)],
  ["Keystrokes measured", ({ result: r }) => String(r.echo.count)],
  ["Echo p50", ({ result: r }) => ms(r.echo.p50)],
  ["Echo p95", ({ result: r }) => ms(r.echo.p95)],
  ["Echo p99", ({ result: r }) => ms(r.echo.p99)],
  ["Echo max", ({ result: r }) => ms(r.echo.max)],
  ["Echoes lost (> 10 s)", ({ result: r }) => String(r.echo.lost)],
  ["Backspace erases that failed", ({ result: r }) => String(r.eraseFailures)],
  ["Output bursts (lines each)", ({ result: r }) => `${r.bursts.count} (${r.bursts.lines})`],
  ["Burst p50 / p95", ({ result: r }) => `${ms(r.bursts.p50)} / ${ms(r.bursts.p95)}`],
  ["Bursts lost (> 60 s)", ({ result: r }) => String(r.bursts.lost)],
  ["Stalls page → host (count)", (e) => stallCount(pageToHost(e)?.count)],
  ["Stalls page → host total", (e) => stallMs(pageToHost(e)?.totalMs)],
  ["Stalls page → host longest", (e) => stallMs(pageToHost(e)?.longestMs)],
  ["Stalls host → page (count)", (e) => stallCount(e.hostToPage?.count)],
  ["Stalls host → page total", (e) => stallMs(e.hostToPage?.totalMs)],
  ["Stalls host → page longest", (e) => stallMs(e.hostToPage?.longestMs)],
  ["Relay socket closes", ({ result: r }) => closes(r)],
  ["Reconnects", ({ result: r }) => String(r.reconnects)],
  ["Forced drops + Settings round-trips", ({ result: r }) => String(r.drops?.length ?? 0)],
  ["... list empty after coming back", ({ result: r }) => String(r.drops?.filter((d) => d.listEmpty).length ?? 0)],
  ["... a pane waiting for its terminal", ({ result: r }) => String(r.drops?.filter((d) => d.waiting).length ?? 0)],
  [
    "... drop to echo again, each",
    ({ result: r }) =>
      r.drops?.map((d) => (d.recoverMs === null ? "none" : `${(d.recoverMs / 1000).toFixed(1)} s`)).join(", ") ?? "-",
  ],
  ["Page errors", ({ result: r }) => String(r.pageErrors.length)],
  ["Console errors", ({ result: r }) => String(r.consoleErrors.count)],
];

const lines = [
  `| | ${entries.map(({ result }) => result.client).join(" | ")} |`,
  `| --- |${entries.map(() => " --- |").join("")}`,
  ...rows.map(([label, cell]) => `| ${label} | ${entries.map(cell).join(" | ")} |`),
  "",
  ...entries.map(({ result }) => `- ${result.client}: ${result.userAgent}`),
];
console.log(entries.length === 0 ? "No soak results." : lines.join("\n"));
