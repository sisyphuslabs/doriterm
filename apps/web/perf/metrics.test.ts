import { describe, expect, test } from "bun:test";
import { initialAssets, sizeAssets } from "./bundle-graph.ts";
import { compareRuns, median } from "./compare.ts";
import { frameMetrics, missedFrames } from "./frame-metrics.ts";
import type { ScenarioRun } from "./measure.ts";
import { summarizeTrace, type TraceEvent } from "./trace-summary.ts";

describe("initialAssets", () => {
  test("lists the module scripts, preloads and stylesheets index.html loads, not lazy, remote or other links", () => {
    const html = `<head>
      <script type="module" crossorigin src="/code/index-a1.js"></script>
      <link rel="modulepreload" crossorigin href="/code/src-b2.js">
      <link rel="stylesheet" crossorigin href="/code/index-c3.css">
      <link rel="icon" href="/icon.svg"><link rel="manifest" href="/manifest.webmanifest">
      <script src="https://cdn.example/x.js"></script><script>inline()</script>
      <link rel="modulepreload" href="/code/src-b2.js">
    </head>`;
    expect(initialAssets(html)).toEqual(["code/index-a1.js", "code/src-b2.js", "code/index-c3.css"]);
  });

  test("sizes each asset raw and gzip-compressed, so 50 KB of new incompressible code adds about 50 KB", () => {
    let state = 0x9e3779b9;
    const noise = new Uint8Array(50_000).map(() => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state & 0xff;
    });
    const [asset] = sizeAssets(["a.js"], () => noise);
    expect(asset?.bytes).toBe(50_000);
    expect(asset?.gzBytes).toBeGreaterThan(45_000);
  });
});

describe("missedFrames", () => {
  test("a 33 ms frame in a 60 Hz run misses one frame at 60 Hz and two at 120 Hz", () => {
    const intervals = [16.7, 16.7, 33.3, 16.7, 16.6];
    expect(missedFrames(intervals, 60)).toBe(1);
    expect(missedFrames(intervals, 120)).toBe(2);
  });

  test("INP is the slowest interaction's longest event, and events outside an interaction do not count", () => {
    const metrics = frameMetrics({
      frames: [0, 16.7, 33.4, 100],
      longFrames: [],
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

describe("compareRuns", () => {
  const run = (build: string, cpuMs: number): ScenarioRun => ({
    scenario: "agents-fling",
    build,
    engine: "chromium",
    round: 0,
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
  });

  test("a median past max(ratio x base, base + floor) regresses; within it, or ungated, passes", () => {
    const base = [run("base", 300), run("base", 320), run("base", 310)];
    const gates = { cpuMs: { ratio: 1.25, floor: 100 } };
    expect(compareRuns(base, [run("c", 405), run("c", 400), run("c", 900)], gates).regressions).toEqual([]);
    const { regressions } = compareRuns(base, [run("c", 420), run("c", 430), run("c", 400)], gates);
    expect(regressions.map((row) => [row.metric, row.limit])).toEqual([["cpuMs", 410]]);
  });

  test("the median of an even count is the mean of the middle two, and nulls are skipped", () => {
    expect(median([4, null, 1, 3, 2])).toBe(2.5);
    expect(median([null])).toBeNull();
  });
});
