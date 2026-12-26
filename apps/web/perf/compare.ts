import type { ScenarioRun } from "./measure.ts";

/** Every number a scenario reports, in the order the table shows them. */
export const METRICS = [
  "cpuMs",
  "restyled",
  "forced",
  "missed60",
  "missed120",
  "worstFrameMs",
  "inpMs",
  "inpDelayMs",
  "inpProcessingMs",
  "inpPresentationMs",
  "longFrames",
  "blockingMs",
  "heapMB",
  "keyP50Ms",
  "keyP95Ms",
  "echoP50Ms",
  "echoP95Ms",
  "readyMs",
] as const;
export type Metric = (typeof METRICS)[number];

/** A ratio gate as thresholds.json writes one: limit = max(ratio x base, base + floor), the floor from an A/A run. */
export interface Gate {
  readonly ratio: number;
  readonly floor: number;
  readonly why?: string;
}
export type Gates = Partial<Record<Metric, Gate>>;

/**
 * The numbers a gated metric's verdict was decided on (#4587), with `rounds` the distinct rounds either side ran.
 * `paired`: the medians of the per-round ratios and differences over the `pairs` rounds present on both sides.
 * `unpaired`: no round was on both sides, so the candidate's median against max(ratio x b, b + floor) on the baseline's.
 * `missing`: one side reported the metric in no run, so nothing was compared and it did not regress.
 */
export type Decision =
  | {
      readonly method: "paired";
      readonly pairs: number;
      readonly rounds: number;
      readonly ratio: number;
      readonly difference: number;
      readonly gate: Gate;
    }
  | {
      readonly method: "unpaired";
      readonly rounds: number;
      readonly candidate: number;
      readonly limit: number;
      readonly gate: Gate;
    }
  | { readonly method: "missing"; readonly rounds: number; readonly gate: Gate };

export interface Row {
  readonly engine: string;
  readonly scenario: string;
  readonly metric: Metric;
  /** The descriptive medians of all runs on each side: what the table shows, not what the verdict compares. */
  readonly baseline: number | null;
  readonly candidate: number | null;
  /** max(ratio x baseline, baseline + floor) on those medians; descriptive only, the verdict is `decision`. */
  readonly limit: number | null;
  /** How the verdict was decided; null for a metric with no gate, which is reported and never failed. */
  readonly decision: Decision | null;
  readonly regressed: boolean;
}

/** The median of the numbers present; null when no run reported the metric (a Chromium-only one on WebKit). */
export function median(values: readonly (number | null)[]): number | null {
  const sorted = values.filter((value): value is number => value !== null).toSorted((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

const keyOf = (run: ScenarioRun): string => `${run.engine}\u0000${run.scenario}`;

/** c / b as the gate reads it: an unchanged zero is no change, any rise from zero is past every ratio. */
const ratioOf = (b: number, c: number): number => (b === 0 ? (c === 0 ? 1 : Number.POSITIVE_INFINITY) : c / b);

/**
 * How `metric` is decided against its gate. Each candidate run is paired with the baseline run of the same round, so a box
 * that drifts during the run (one measured CPU climbing 440 -> 820 ms over five rounds, for every build alike) moves
 * both sides of a pair: the candidate regresses when the median of its per-round ratios passes `ratio` and the median of
 * its per-round differences passes `floor`, which is max(ratio x base, base + floor) applied round by round. Rounds
 * present on one side only are left out; with no pair at all the candidate's median is compared with
 * max(ratio x b, b + floor) on the baseline's, that expression exactly: rewritten as a ratio and a difference it can
 * decide another way in floating point (166.7 -> 216.71 at 1.3 and 50 passes the max, but c / b is exactly 1.3).
 */
function decide(base: readonly ScenarioRun[], cand: readonly ScenarioRun[], metric: Metric, gate: Gate): Decision {
  const pairs = cand.flatMap((run) => {
    const c = run[metric];
    const b = base.find((other) => other.round === run.round)?.[metric];
    return c === null || b === null || b === undefined ? [] : [[b, c] as const];
  });
  const rounds = new Set([...base, ...cand].map((run) => run.round)).size;
  if (pairs.length === 0) {
    const [b, c] = [median(base.map((run) => run[metric])), median(cand.map((run) => run[metric]))];
    if (b === null || c === null) return { method: "missing", rounds, gate };
    return { method: "unpaired", rounds, candidate: c, limit: Math.max(b * gate.ratio, b + gate.floor), gate };
  }
  const ratio = median(pairs.map(([b, c]) => ratioOf(b, c))) ?? 1;
  const difference = median(pairs.map(([b, c]) => c - b)) ?? 0;
  return { method: "paired", pairs: pairs.length, rounds, ratio, difference, gate };
}

function passes(decision: Decision): boolean {
  if (decision.method === "missing") return false;
  if (decision.method === "unpaired") return decision.candidate > decision.limit;
  return decision.ratio > decision.gate.ratio && decision.difference > decision.gate.floor;
}

/**
 * Compares the candidate's medians with the baseline's, per engine, scenario and metric, for the table; a gated metric's
 * verdict pairs the rounds (see `decide`). A metric with no gate is reported, never failed.
 * A scenario that has no baseline run (every round of it failed there) cannot be compared: it is listed in `unmatched`
 * as `<engine> <scenario>`, for the caller to report and fail on.
 */
export function compareRuns(
  baseline: readonly ScenarioRun[],
  candidate: readonly ScenarioRun[],
  gates: Gates,
): { rows: Row[]; regressions: Row[]; unmatched: string[] } {
  const keys = [...new Set(candidate.map(keyOf))].toSorted();
  const unmatched: string[] = [];
  const rows = keys.flatMap((key) => {
    const base = baseline.filter((run) => keyOf(run) === key);
    const cand = candidate.filter((run) => keyOf(run) === key);
    const [engine = "", scenario = ""] = key.split("\u0000");
    if (base.length === 0) {
      unmatched.push(`${engine} ${scenario}`);
      return [];
    }
    return METRICS.map((metric): Row => {
      const b = median(base.map((run) => run[metric]));
      const c = median(cand.map((run) => run[metric]));
      const gate = gates[metric];
      const limit = gate === undefined || b === null ? null : Math.max(b * gate.ratio, b + gate.floor);
      const decision = gate === undefined ? null : decide(base, cand, metric, gate);
      return {
        engine,
        scenario,
        metric,
        baseline: b,
        candidate: c,
        limit,
        decision,
        regressed: decision !== null && passes(decision),
      };
    });
  });
  return { rows, regressions: rows.filter((row) => row.regressed), unmatched };
}

const show = (value: number | null): string =>
  value === null ? "-" : Number.isInteger(value) ? String(value) : value.toFixed(1);

/** One row per run, every metric: what each round measured. */
export function renderRuns(runs: readonly ScenarioRun[]): string {
  const head = `| Build | Engine | Scenario | Round | ${METRICS.join(" | ")} |`;
  const rule = `|${" --- |".repeat(METRICS.length + 4)}`;
  const lines = runs.map(
    (run) =>
      `| ${run.build} | ${run.engine} | ${run.scenario} | ${run.round} | ${METRICS.map((metric) => show(run[metric])).join(" | ")} |`,
  );
  return [head, rule, ...lines].join("\n");
}

/** The unit a metric is measured in, for the decision column: its name says it. */
const unitOf = (metric: Metric): string => (metric.endsWith("Ms") ? " ms" : metric.endsWith("MB") ? " MB" : "");

/** The comparison a statistic made with its threshold: strictly past it, or not. */
const over = (passed: boolean): string => (passed ? ">" : "<=");

/**
 * A deciding number as it was compared: every digit JavaScript round-trips, never rounded, so a printed statistic can
 * never read as past a threshold it is not past (1.3000038 is not "1.300 > 1.3").
 */
const exact = (value: number): string => (Number.isFinite(value) ? String(value) : "inf");

const signed = (value: number, unit: string): string => `${value >= 0 ? "+" : ""}${exact(value)}${unit}`;

/** The statistics the verdict was decided on, each beside the threshold it had to pass (strictly) to regress. */
function renderDecision(metric: Metric, decision: Decision | null): string {
  if (decision === null) return "-";
  const { gate } = decision;
  if (decision.method === "missing") return `missing: not compared (${decision.rounds} rounds)`;
  const unit = unitOf(metric);
  if (decision.method === "unpaired") {
    const limit = `max(${gate.ratio} x base, base ${signed(gate.floor, unit)})`;
    return (
      `unpaired (no round on both of ${decision.rounds}): median ${exact(decision.candidate)}${unit} ` +
      `${over(decision.candidate > decision.limit)} ${limit} = ${exact(decision.limit)}${unit}`
    );
  }
  return (
    `paired ${decision.pairs}/${decision.rounds} rounds: ratio ${exact(decision.ratio)} ${over(decision.ratio > gate.ratio)} ${gate.ratio}, ` +
    `diff ${signed(decision.difference, unit)} ${over(decision.difference > gate.floor)} ${signed(gate.floor, unit)}`
  );
}

/**
 * The comparison as a table: the descriptive medians side by side and their change, then the paired statistics the
 * verdict was decided on with their thresholds (#4587), and the verdict on gated rows.
 */
export function renderVerdict(rows: readonly Row[], base: string, cand: string): string {
  const head = `| Engine | Scenario | Metric | ${base} | ${cand} | Median change | Decided on | Verdict |`;
  const lines = rows.map((row) => {
    const change =
      row.baseline === null || row.candidate === null || row.baseline === 0
        ? "-"
        : `${(((row.candidate - row.baseline) / row.baseline) * 100).toFixed(1)}%`;
    const verdict =
      row.decision === null
        ? "ungated"
        : row.regressed
          ? "**REGRESSED**"
          : row.decision.method === "missing"
            ? "not compared"
            : "ok";
    return `| ${row.engine} | ${row.scenario} | ${row.metric} | ${show(row.baseline)} | ${show(row.candidate)} | ${change} | ${renderDecision(row.metric, row.decision)} | ${verdict} |`;
  });
  return [head, `|${" --- |".repeat(8)}`, ...lines].join("\n");
}
