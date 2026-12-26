/**
 * The render bench's arithmetic (#670), kept pure so a test can catch a wrong measurement or a wrong verdict: frame
 * intervals and their nearest-rank percentiles, the pane grid, the bytes a workload writes, and the release gate's
 * comparison of a candidate's runs with the last release's.
 */
import type { Tree } from "../e2e/layout-doc.ts";

/** A run of the bench at one pane count, as render.bench.ts writes it. */
export interface BenchRun {
  /** Which build of the web client ran: a label such as `candidate` or `v0.1.2`. */
  readonly build: string;
  readonly panes: number;
  /** Every pane in view while each pane's program writes the workload. */
  readonly visible: {
    readonly frames: number;
    readonly frameP50: number;
    readonly frameP95: number;
    readonly frameMax: number;
    /** Main-thread task time over wall time, 0..1, from Chromium's TaskDuration. */
    readonly busyShare: number;
    readonly longTasks: number;
    /** Total `longtask` time: it keeps growing after the main thread is saturated, where busyShare cannot (#844). */
    readonly longTaskMs: number;
    /** From the last program finishing to every pane showing its last line. */
    readonly catchUpMs: number;
    readonly heapMB: number;
    readonly domNodes: number;
  };
  /** The same workload while the panes' tab is not the selected one. */
  readonly hidden: {
    readonly busyShare: number;
    /** From selecting the tab again to every pane showing the hidden phase's last line. */
    readonly showCatchUpMs: number;
  };
  /** The same workload again with the panes in view, while the bench tab's Close is clicked (#560, #986). */
  readonly prompt: {
    /** Each click's time from its pointerdown to the Close question on screen, in the page's own clock. */
    readonly closeMs: readonly number[];
  };
  /** Every pane in view while each program prints a fixed byte count as fast as it can. */
  readonly unpaced: {
    /** The programs' bytes over the time from the start until every pane shows its last line: drawing throughput. */
    readonly drawnBytesPerSec: number;
  };
}

/** Below this many intervals a nearest-rank p95 is close to the largest one: the window is too short to report. */
export const MIN_FRAMES = 20;

/** Nearest-rank percentile of ascending samples: the sample at rank ceil(p/100 * n), 1-based. */
function percentile(sorted: readonly number[], p: number): number {
  const value = sorted[Math.max(1, Math.ceil((p * sorted.length) / 100)) - 1];
  if (value === undefined) throw new Error("no samples to take a percentile of");
  return value;
}

/** Frame intervals from requestAnimationFrame timestamps (ms): their count, p50, p95 and largest. */
export function frameStats(stamps: readonly number[]): { frames: number; p50: number; p95: number; max: number } {
  const intervals = stamps.slice(1).map((stamp, at) => stamp - (stamps[at] ?? stamp));
  if (intervals.length < MIN_FRAMES) {
    throw new Error(`a frame p95 needs at least ${MIN_FRAMES} frames, got ${intervals.length}`);
  }
  const sorted = intervals.toSorted((a, b) => a - b);
  return {
    frames: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: percentile(sorted, 100),
  };
}

/** Panes per row for `panes` panes in a landscape window: rows of near-equal length, more columns than rows. */
export function gridOf(panes: number): number[] {
  const columns = Math.ceil(Math.sqrt(panes * 1.6));
  const rows = Math.ceil(panes / columns);
  return Array.from({ length: rows }, (_, row) => Math.floor(panes / rows) + (row < panes % rows ? 1 : 0));
}

/** The {@link gridOf} grid as a herdr-app split tree: one column of rows, each row its panes. */
export function gridTree(addresses: readonly string[]): Tree[] {
  let next = 0;
  const rows = gridOf(addresses.length).map((width, row) => ({
    id: `bench-row-${row}`,
    axis: "row" as const,
    children: Array.from({ length: width }, () => {
      const at = next;
      next += 1;
      return { pane: `bench-p${at}`, terminal: addresses[at] ?? "" };
    }),
  }));
  return rows.length === 1 ? (rows[0]?.children ?? []) : [{ id: "bench-rows", axis: "column", children: rows }];
}

/** What one pane's program prints per phase: `chunk` and a newline every tick. */
export interface Workload {
  readonly chunk: string;
  readonly ticks: number;
}

/** The bytes pane `pane`'s program writes in `phase`: every tick's chunk and newline, then its end line. */
export function workloadBytes(workload: Workload, pane: number, phase: number): number {
  const line = Buffer.byteLength(`${workload.chunk}\n`);
  return workload.ticks * line + Buffer.byteLength(`bench-end-${phase}-${pane}\n`);
}

export function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 0) throw new Error("no values to take a median of");
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/**
 * How far a candidate may move from the baseline in a pair. A metric that grows when worse fails
 * past `ratio` times the baseline AND `floor` above it (so a tiny absolute change on a tiny value is noise); one that
 * shrinks when worse (drawn bytes per second) has a ratio below 1 and fails under `ratio` times the baseline.
 * A metric with a `ceiling` cannot pass it (a share of wall time cannot pass 1): where the limit is at or past it, the
 * metric cannot fail, so that row is reported ungated rather than passed (#844: main busy at 50 panes).
 */
export interface Limit {
  readonly ratio: number;
  readonly floor: number;
  readonly ceiling?: number;
  /** A product budget the candidate's median must stay within whatever the baseline measured (Close prompt: 200 ms). */
  readonly max?: number;
}

export const GATED = [
  "frameP95",
  "busyShare",
  "longTaskMs",
  "catchUpMs",
  "drawnBytesPerSec",
  "heapMB",
  "hiddenBusyShare",
  "showCatchUpMs",
  "closePromptMs",
] as const;
export type Gated = (typeof GATED)[number];
export type Thresholds = Readonly<Record<Gated, Limit>>;

const read = (run: BenchRun, metric: Gated): number => {
  if (metric === "hiddenBusyShare") return run.hidden.busyShare;
  if (metric === "showCatchUpMs") return run.hidden.showCatchUpMs;
  if (metric === "drawnBytesPerSec") return run.unpaced.drawnBytesPerSec;
  if (metric === "closePromptMs") return median(run.prompt.closeMs);
  return run.visible[metric];
};

export interface Row {
  readonly panes: number;
  readonly metric: Gated;
  readonly baseline: number;
  readonly candidate: number;
  readonly pairedRatio: number;
  readonly threshold: Limit;
  /** False where the limit is at or past the metric's ceiling: the row is reported, but it cannot fail. */
  readonly gated: boolean;
  readonly regressed: boolean;
}

/**
 * Use candidate / baseline, with the absolute floor applied to each pair. For a small baseline, scale the change
 * by the baseline at which the floor and ratio allow the same increase. This keeps equal readings at 1, handles
 * zero long-task time and crosses the ratio exactly when both the ratio and the floor are exceeded.
 */
function pairRatio(b: number, c: number, metric: Gated, { ratio, floor }: Limit): number {
  if (!Number.isFinite(b) || !Number.isFinite(c) || b < 0 || c < 0) throw new Error(`invalid reading for ${metric}`);
  if (ratio > 1 && b * (ratio - 1) < floor) return 1 + ((c - b) * (ratio - 1)) / floor;
  if (b === 0) throw new Error(`zero baseline for ${metric}`);
  return c / b;
}

/** Each build's runs arrive in round order within a pane count. Keep the pairing until after division (#4025). */
export function compareRuns(
  baseline: readonly BenchRun[],
  candidate: readonly BenchRun[],
  thresholds: Thresholds,
): { rows: Row[]; regressions: Row[] } {
  const counts = [...new Set([...candidate, ...baseline].map((run) => run.panes))];
  if (!counts.length) throw new Error("no runs to compare");
  const rows = counts
    .flatMap((panes) => {
      const base = baseline.filter((run) => run.panes === panes);
      if (base.length === 0) throw new Error(`no baseline run with ${panes} panes to compare with`);
      const cand = candidate.filter((run) => run.panes === panes);
      if (base.length !== cand.length)
        throw new Error(`unmatched rounds at ${panes} panes: ${base.length} vs ${cand.length}`);
      return GATED.map((metric): Row => {
        const threshold = thresholds[metric];
        const { ratio, floor, ceiling, max } = threshold;
        const pairs = base.map((run, i) => {
          const other = cand[i];
          if (!other) throw new Error(`missing candidate round ${i + 1}`);
          return pairRatio(read(run, metric), read(other, metric), metric, threshold);
        });
        const pairedRatio = median(pairs);
        const b = median(base.map((run) => read(run, metric)));
        const c = median(cand.map((run) => read(run, metric)));
        const gated = ceiling === undefined || Math.max(b * ratio, b + floor) < ceiling;
        const outside = ratio < 1 ? pairedRatio < ratio : pairedRatio > ratio;
        const regressed = (gated && outside) || (max !== undefined && c > max);
        return { panes, metric, baseline: b, candidate: c, pairedRatio, threshold, gated, regressed };
      });
    })
    .toSorted((a, b) => a.panes - b.panes);
  return { rows, regressions: rows.filter((row) => row.regressed) };
}

const fixed = (value: number, digits: number): string => value.toFixed(digits);

/** The bench's table: one row per run. */
export function renderTable(runs: readonly BenchRun[]): string {
  const head =
    "| Build | Panes | Frame p50 ms | Frame p95 ms | Frame max ms | Main busy | Long tasks (ms) | Drawn KiB/s | Catch-up ms | Heap MB | DOM nodes | Hidden busy | Show catch-up ms | Close prompt ms |";
  const rule = `|${" --- |".repeat(14)}`;
  const rows = runs.map(({ build, panes, visible: v, hidden: h, unpaced: u, prompt }) =>
    [
      build,
      panes,
      fixed(v.frameP50, 1),
      fixed(v.frameP95, 1),
      fixed(v.frameMax, 1),
      `${fixed(v.busyShare * 100, 1)}%`,
      `${v.longTasks} (${Math.round(v.longTaskMs)})`,
      fixed(u.drawnBytesPerSec / 1024, 1),
      Math.round(v.catchUpMs),
      fixed(v.heapMB, 1),
      v.domNodes,
      `${fixed(h.busyShare * 100, 1)}%`,
      Math.round(h.showCatchUpMs),
      `${Math.round(median(prompt.closeMs))} (${prompt.closeMs.map((ms) => Math.round(ms)).join(", ")})`,
    ].join(" | "),
  );
  return [head, rule, ...rows.map((row) => `| ${row} |`)].join("\n");
}

const verdictOf = (row: Row): string => {
  if (!row.gated) return "ungated (limit past the ceiling)";
  return row.regressed ? "REGRESSED" : "ok";
};

/** Show both raw medians for context and the paired value the gate actually uses. */
export function renderVerdict(rows: readonly Row[], baseline: string, candidate: string): string {
  const head = `| Panes | Metric | ${baseline} median | ${candidate} median | Paired ratio (median, floor applied) | Required | Verdict |`;
  const lines = rows.map((row) => {
    const { ratio, max } = row.threshold;
    const required = `${ratio < 1 ? "≥" : "≤"} ${ratio}×${max === undefined ? "" : ` and median ≤ ${max}`}`;
    return `| ${row.panes} | ${row.metric} | ${fixed(row.baseline, 3)} | ${fixed(row.candidate, 3)} | ${fixed(row.pairedRatio, 3)}× | ${required} | ${verdictOf(row)} |`;
  });
  return [head, "| --- | --- | --- | --- | --- | --- | --- |", ...lines].join("\n");
}
