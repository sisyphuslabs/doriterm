import { inpEvent } from "./frame-metrics.ts";
import type { ScenarioRun } from "./measure.ts";
import type { FrameScript, LongFrame, ProbeRecord } from "./probe.ts";

/** The numbers attribution adds to a run: INP's three phases (they sum to `inpMs`) and LoAF blocking time. */
export interface AttributionMetrics {
  readonly inpDelayMs: number | null;
  readonly inpProcessingMs: number | null;
  readonly inpPresentationMs: number | null;
  /** Summed LoAF `blockingDuration`: frame time past 50 ms during which input had to wait. Null without LoAF. */
  readonly blockingMs: number | null;
}

/** One script source's share of the long frames: its time and forced style and layout summed over `count` runs. */
export interface ScriptShare extends FrameScript {
  readonly count: number;
}

/** Which input the INP interaction was, and the long-frame scripts that ran while it waited to be answered. */
export interface InpCause {
  readonly event: string;
  readonly target: string;
  readonly scripts: readonly ScriptShare[];
}

/** What a run's slow frames and slowest interaction are made of, kept in its JSON beside the numbers. */
export interface Attribution {
  readonly inp: InpCause | null;
  /** The scripts that ran longest across every long frame, slowest first. */
  readonly top: readonly ScriptShare[];
}

const TOP = 5;

/**
 * Names a LoAF script by function and built file, without the content hash Vite puts in chunk names, so the same code
 * reads the same in a base and a candidate build: `blur assets/push-stack.js:4021`.
 */
export function scriptSource(url: string, fn: string, at: number): string {
  let file = "(inline)";
  if (url !== "") {
    const path = URL.canParse(url) ? new URL(url).pathname : url;
    file = path.replace(/^\//, "").replace(/-[\w-]{8}(\.m?js)$/, "$1");
  }
  return `${fn === "" ? "(anonymous)" : fn} ${file}${at >= 0 && url !== "" ? `:${at}` : ""}`;
}

/** Sums scripts by source, slowest first; the invoker kept is the one of the source's longest single run. */
function share(scripts: readonly (FrameScript & { readonly count?: number })[]): ScriptShare[] {
  const bySource = new Map<string, { row: ScriptShare; longest: number }>();
  for (const script of scripts) {
    const count = script.count ?? 1;
    const known = bySource.get(script.source);
    if (known === undefined) {
      bySource.set(script.source, { row: { ...script, count }, longest: script.durationMs });
      continue;
    }
    const lead = script.durationMs > known.longest ? script : known.row;
    known.row = {
      ...known.row,
      invoker: lead.invoker,
      invokerType: lead.invokerType,
      durationMs: known.row.durationMs + script.durationMs,
      forcedMs: known.row.forcedMs + script.forcedMs,
      count: known.row.count + count,
    };
    known.longest = Math.max(known.longest, script.durationMs);
  }
  return [...bySource.values()].map(({ row }) => row).toSorted((a, b) => b.durationMs - a.durationMs);
}

const overlaps = (frame: LongFrame, start: number, end: number): boolean =>
  frame.start < end && frame.start + frame.duration > start;

/** Split the winning event into phases and charge it only the long frames overlapping its wait for paint. */
export function attribute(record: ProbeRecord): {
  metrics: AttributionMetrics;
  inp: InpCause | null;
  top: ScriptShare[];
} {
  const frames = record.longFrames ?? [];
  const blockingMs = record.longFrames === null ? null : frames.reduce((sum, frame) => sum + frame.blocking, 0);
  const top = share(frames.flatMap((frame) => frame.scripts)).slice(0, TOP);
  const winner = inpEvent(record.events);
  if (winner === undefined)
    return {
      metrics: { inpDelayMs: null, inpProcessingMs: null, inpPresentationMs: null, blockingMs },
      inp: null,
      top,
    };
  const { start, duration } = winner;
  const end = start + duration;
  // Event Timing rounds durations to 8 ms. Like web-vitals, group handlers by estimated paint, not interaction ID.
  let first = end;
  let last = start;
  for (const event of record.events) {
    if (Math.abs(event.start + event.duration - end) > 8) continue;
    first = Math.min(first, event.processingStart);
    last = Math.max(last, event.processingEnd);
  }
  // Rounding can put even the winning handler outside the reported interval.
  const processingStart = Math.max(start, first);
  const processingEnd = Math.min(end, last);
  return {
    metrics: {
      inpDelayMs: processingStart - start,
      inpProcessingMs: processingEnd - processingStart,
      inpPresentationMs: end - processingEnd,
      blockingMs,
    },
    inp: {
      event: winner.name,
      target: winner.target,
      scripts: share(frames.filter((frame) => overlaps(frame, start, end)).flatMap((frame) => frame.scripts)).slice(
        0,
        TOP,
      ),
    },
    top,
  };
}

const listed = (rows: readonly ScriptShare[], times: boolean): string =>
  rows.length === 0
    ? "-"
    : rows.map((row) => `${row.source} (${Math.round(row.durationMs)}${times ? `, ${row.count}x` : ""})`).join("<br>");
const ms = (value: number | null): string => (value === null ? "-" : String(Math.round(value)));

/**
 * One row per build, engine and scenario: the INP interaction of its slowest round with that round's phases and the
 * scripts in its frames, then the scripts that took the most long-frame time summed over every round.
 */
export function renderAttribution(runs: readonly ScenarioRun[]): string {
  const groups = Map.groupBy(runs, (run) => `${run.build}\u0000${run.engine}\u0000${run.scenario}`);
  const head =
    "| Build | Engine | Scenario | INP interaction | Delay / processing / presentation ms | INP scripts (ms) | Top long-frame scripts (ms, runs) |";
  const lines = [...groups.values()].map((group) => {
    const slowest = group.toSorted((a, b) => (b.inpMs ?? -1) - (a.inpMs ?? -1))[0];
    if (slowest === undefined) return "";
    const inp = slowest.attribution.inp;
    const top = share(group.flatMap((run) => run.attribution.top)).slice(0, TOP);
    return `| ${slowest.build} | ${slowest.engine} | ${slowest.scenario} | ${inp === null ? "-" : `${inp.event} on ${inp.target}`} | ${inp === null ? "-" : `${ms(slowest.inpDelayMs)} / ${ms(slowest.inpProcessingMs)} / ${ms(slowest.inpPresentationMs)}`} | ${listed(inp?.scripts ?? [], false)} | ${listed(top, true)} |`;
  });
  return [head, `|${" --- |".repeat(7)}`, ...lines].join("\n");
}
