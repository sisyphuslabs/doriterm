import { describe, expect, test } from "bun:test";
import { compareRuns, median } from "./compare.ts";
import { frameMetrics, missedFrames } from "./frame-metrics.ts";
import type { ScenarioRun } from "./measure.ts";
import { summarizeTrace, type TraceEvent } from "./trace-summary.ts";

describe("missedFrames", () => {
  test("a 33 ms frame in a 60 Hz run misses one frame at 60 Hz and two at 120 Hz", () => {
    const intervals = [16.7, 16.7, 33.3, 16.7, 16.6];
    expect(missedFrames(intervals, 60)).toBe(1);
    expect(missedFrames(intervals, 120)).toBe(2);
  });

  test("sustained jank counts in full: every 58 ms frame misses 2 at 60 Hz and 5 at 120 Hz", () => {
    const janky = Array.from({ length: 40 }, () => 58);
    expect(missedFrames(janky, 60)).toBe(80);
    expect(missedFrames(janky, 120)).toBe(200);
  });

  test("long frames are LoAF entries where the engine has them, even none; intervals only where it has none", () => {
    const frames = [0, 16.7, 33.4, 100];
    expect(frameMetrics({ frames, longFrames: [], events: [] }).longFrames).toBe(0);
    expect(frameMetrics({ frames, longFrames: [62, 80], events: [] }).longFrames).toBe(2);
    expect(frameMetrics({ frames, longFrames: null, events: [] }).longFrames).toBe(1);
  });

  test("INP is the slowest interaction's longest event, and events outside an interaction do not count", () => {
    const metrics = frameMetrics({
      frames: [0, 16.7, 33.4, 100],
      longFrames: null,
      events: [
        { interaction: 0, duration: 400 },
        { interaction: 7, duration: 40 },
        { interaction: 7, duration: 72 },
        { interaction: 9, duration: 24 },
      ],
    });
    expect(metrics.inpMs).toBe(72);
    expect(metrics.worstFrameMs).toBeCloseTo(66.6);
    expect(metrics.longFrames).toBe(1);
  });
});

describe("summarizeTrace", () => {
  const main = { pid: 2, tid: 5 };
  const event = (name: string, ts: number, dur: number, args: Record<string, unknown> = {}): TraceEvent => ({
    name,
    ph: "X",
    ...main,
    ts,
    dur,
    args,
  });

  test("CPU is top-level task time on the busiest renderer main thread; forced passes carry a JS stack", () => {
    const trace: TraceEvent[] = [
      { name: "thread_name", ph: "M", ...main, ts: 0, args: { name: "CrRendererMain" } },
      { name: "thread_name", ph: "M", pid: 3, tid: 1, ts: 0, args: { name: "CrRendererMain" } },
      { name: "RunTask", ph: "X", pid: 3, tid: 1, ts: 0, dur: 10 },
      event("RunTask", 0, 4000),
      event("RunTask", 1000, 500),
      event("RunTask", 5000, 2000),
      event("UpdateLayoutTree", 100, 50, { elementCount: 120, beginData: { stackTrace: [{ functionName: "f" }] } }),
      event("UpdateLayoutTree", 5100, 50, { elementCount: 30 }),
      event("Layout", 5200, 50, { beginData: { stackTrace: [] } }),
    ];
    expect(summarizeTrace(trace)).toEqual({ cpuMs: 6, restyled: 150, forced: 1 });
  });
});

const run = (build: string, cpuMs: number, round = 0): ScenarioRun => ({
  scenario: "agents-fling",
  build,
  engine: "chromium",
  round,
  cpuMs,
  restyled: 10,
  forced: 1,
  heapMB: 12,
  frames: 60,
  worstFrameMs: 16.7,
  missed60: 0,
  missed120: 0,
  longFrames: 0,
  inpMs: null,
  keyP50Ms: null,
  keyP95Ms: null,
  echoP50Ms: null,
  echoP95Ms: null,
});

const rounds = (build: string, values: readonly number[]) => values.map((cpu, round) => run(build, cpu, round));
const gates = { cpuMs: { ratio: 1.25, floor: 100 } };

describe("compareRuns", () => {
  test("a candidate regresses past max(ratio x base, base + floor) round by round; within it, or ungated, passes", () => {
    const base = rounds("base", [300, 320, 310]);
    expect(compareRuns(base, rounds("c", [395, 400, 900]), gates).regressions).toEqual([]);
    const { regressions } = compareRuns(base, rounds("c", [420, 430, 400]), gates);
    expect(regressions.map((row) => [row.metric, row.limit])).toEqual([["cpuMs", 410]]);
    expect(compareRuns(base, rounds("c", [900, 900, 900]), {}).regressions).toEqual([]);
  });

  test("a box that slows down round by round fails neither an A/A pair nor hides a real regression", () => {
    const drift = [440, 460, 590, 820, 740];
    expect(
      compareRuns(
        rounds("a", drift),
        rounds(
          "b",
          drift.map((cpu) => cpu * 1.08),
        ),
        gates,
      ).regressions,
    ).toEqual([]);
    const slower = drift.map((cpu) => cpu * 1.5);
    expect(compareRuns(rounds("a", drift), rounds("b", slower), gates).regressions.map((row) => row.metric)).toEqual([
      "cpuMs",
    ]);
  });

  test("the median of an even count is the mean of the middle two, and nulls are skipped", () => {
    expect(median([4, null, 1, 3, 2])).toBe(2.5);
    expect(median([null])).toBeNull();
  });

  test("a scenario with no baseline run is listed as unmatched instead of ending the comparison", () => {
    const other = { ...run("c", 300), scenario: "agent-open" };
    const verdict = compareRuns([run("base", 300)], [run("c", 310), other], { cpuMs: { ratio: 1.25, floor: 100 } });
    expect(verdict.unmatched).toEqual(["chromium agent-open"]);
    expect(verdict.rows.every((row) => row.scenario === "agents-fling")).toBe(true);
  });
});
