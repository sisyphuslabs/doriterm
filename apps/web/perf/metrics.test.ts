import { describe, expect, test } from "bun:test";
import { budgetInput, runInput } from "./report-input.ts";
import { compareRuns, median, renderVerdict } from "./compare.ts";
import { frameMetrics, missedFrames } from "./frame-metrics.ts";
import type { ScenarioRun } from "./measure.ts";
import { summarizeTrace, type TraceEvent } from "./trace-summary.ts";

/** A long animation frame of `duration` ms with no scripts. */
const long = (duration: number) => ({ start: 0, duration, blocking: duration - 50, styleAndLayoutMs: 0, scripts: [] });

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
    expect(frameMetrics({ frames, longFrames: [long(62), long(80)], events: [] }).longFrames).toBe(2);
    expect(frameMetrics({ frames, longFrames: null, events: [] }).longFrames).toBe(1);
  });

  test("INP is the slowest interaction's longest event, and events outside an interaction do not count", () => {
    const metrics = frameMetrics({
      frames: [0, 16.7, 33.4, 100],
      longFrames: null,
      events: [
        [0, 400],
        [7, 40],
        [7, 72],
        [9, 24],
      ].map(([interaction = 0, duration = 0]) => ({
        interaction,
        duration,
        name: "click",
        target: "button",
        start: 0,
        processingStart: 0,
        processingEnd: 0,
      })),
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
  inpDelayMs: null,
  inpProcessingMs: null,
  inpPresentationMs: null,
  blockingMs: null,
  keyP50Ms: null,
  keyP95Ms: null,
  echoP50Ms: null,
  echoP95Ms: null,
  readyMs: null,
  attribution: { inp: null, top: [] },
});

const rounds = (build: string, values: readonly number[]) => values.map((cpu, round) => run(build, cpu, round));
const gates = { cpuMs: { ratio: 1.25, floor: 100 } };

/** The verdict rule as it stood before #4587: pairs by round, else max(ratio x base, base + floor) on the two medians. */
const before = (base: readonly ScenarioRun[], cand: readonly ScenarioRun[], gate: { ratio: number; floor: number }) => {
  const pairs = cand.flatMap((c) => {
    const b = base.find((other) => other.round === c.round)?.cpuMs;
    return c.cpuMs === null || b === null || b === undefined ? [] : [[b, c.cpuMs] as const];
  });
  if (pairs.length === 0) {
    const [b, c] = [median(base.map((r) => r.cpuMs)), median(cand.map((r) => r.cpuMs))];
    return b !== null && c !== null && c > Math.max(b * gate.ratio, b + gate.floor);
  }
  const ratio = median(pairs.map(([b, c]) => (b === 0 ? (c === 0 ? 1 : Number.POSITIVE_INFINITY) : c / b))) ?? 1;
  return ratio > gate.ratio && (median(pairs.map(([b, c]) => c - b)) ?? 0) > gate.floor;
};

/** The cpuMs row of a comparison. */
const cpuRow = (rows: ReturnType<typeof compareRuns>["rows"]) => rows.find((row) => row.metric === "cpuMs");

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

  describe("the verdict shows the statistics it was decided on, not the two medians (#4587)", () => {
    const tight = { cpuMs: { ratio: 1.1, floor: 50 } };

    test("paired regressed while the medians sit under their limit: the table shows the pairs that decided it", () => {
      const { rows } = compareRuns(rounds("base", [1000, 2000, 3000]), rounds("c", [1300, 2100, 3400]), tight);
      const row = cpuRow(rows);
      expect([row?.candidate, row?.limit, row?.regressed]).toEqual([2100, 2200, true]);
      const table = renderVerdict(rows, "base", "c");
      expect(table).toContain("Decided on");
      expect(table).not.toContain("| Limit |");
      expect(table).toContain(
        "| 2000 | 2100 | 5.0% | paired 3/3 rounds: ratio 1.1333333333333333 > 1.1, diff +300 ms > +50 ms | **REGRESSED** |",
      );
    });

    test("the medians past their limit while the pairs are not: ok, and the table says why", () => {
      const { rows } = compareRuns(rounds("base", [1000, 2000, 3000]), rounds("c", [3300, 1900, 2900]), tight);
      const row = cpuRow(rows);
      expect([row?.candidate, row?.limit, row?.regressed]).toEqual([2900, 2200, false]);
      expect(renderVerdict(rows, "base", "c")).toContain(
        "paired 3/3 rounds: ratio 0.9666666666666667 <= 1.1, diff -100 ms <= +50 ms | ok |",
      );
    });

    test("a round on one side only is left out, and the pair count says so, whichever side ran it", () => {
      const candidate = [...rounds("c", [1300, 2100]), run("c", 9000, 7)];
      const extraCandidate = cpuRow(compareRuns(rounds("base", [1000, 2000]), candidate, tight).rows);
      expect(extraCandidate?.decision).toMatchObject({ method: "paired", pairs: 2, rounds: 3 });
      const baseline = [...rounds("base", [1000, 2000]), run("base", 9000, 7)];
      const extraBaseline = compareRuns(baseline, rounds("c", [1300, 2100]), tight).rows;
      expect(cpuRow(extraBaseline)?.decision).toMatchObject({ method: "paired", pairs: 2, rounds: 3 });
      expect(renderVerdict(extraBaseline, "base", "c")).toContain("paired 2/3 rounds");
      const offset = compareRuns(rounds("base", [1000, 2000]), [run("c", 2100, 1), run("c", 3000, 2)], tight).rows;
      expect(cpuRow(offset)?.decision).toMatchObject({ method: "paired", pairs: 1, rounds: 3 });
    });

    test("with no round on both sides the medians decide on max(ratio x base, base + floor), and the table says so", () => {
      const { rows } = compareRuns([run("base", 100, 0)], [run("c", 200, 5)], tight);
      expect(cpuRow(rows)?.decision).toMatchObject({ method: "unpaired", rounds: 2, candidate: 200, limit: 150 });
      expect(cpuRow(rows)?.regressed).toBe(true);
      expect(renderVerdict(rows, "base", "c")).toContain(
        "unpaired (no round on both of 2): median 200 ms > max(1.1 x base, base +50 ms) = 150 ms | **REGRESSED** |",
      );
    });

    test("the unpaired fallback decides on that expression exactly, as it did, where a ratio would decide otherwise", () => {
      // 166.7 x 1.3 is 216.70999999999998, so 216.71 passes it; 216.71 / 166.7 is exactly 1.3, which does not.
      const stock = { cpuMs: { ratio: 1.3, floor: 50 } };
      const rows = compareRuns([run("base", 166.7, 0)], [run("c", 216.71, 1)], stock).rows;
      expect(cpuRow(rows)?.regressed).toBe(true);
      expect(renderVerdict(rows, "base", "c")).toContain(
        "median 216.71 ms > max(1.3 x base, base +50 ms) = 216.70999999999998 ms",
      );
    });

    test("a metric one side never reported is missing: not compared, not regressed, and not shown as ungated", () => {
      const { rows } = compareRuns([run("base", 100)], [{ ...run("c", 100), cpuMs: null }], tight);
      expect(cpuRow(rows)?.decision).toEqual({ method: "missing", rounds: 1, gate: tight.cpuMs });
      expect(cpuRow(rows)?.regressed).toBe(false);
      expect(renderVerdict(rows, "base", "c")).toContain("| missing: not compared (1 rounds) | not compared |");
    });

    test("a statistic equal to its threshold does not pass it: both must be strictly past", () => {
      const atRatio = cpuRow(compareRuns([run("base", 1000)], [run("c", 1100)], tight).rows);
      expect(atRatio?.regressed).toBe(false);
      const atFloor = cpuRow(compareRuns([run("base", 100)], [run("c", 150)], tight).rows);
      expect(atFloor?.regressed).toBe(false);
      expect(cpuRow(compareRuns([run("base", 100)], [run("c", 151)], tight).rows)?.regressed).toBe(true);
    });

    test("a deciding number is printed whole, so it never reads as past a threshold it is not, nor short of one it passed", () => {
      const rows = compareRuns([run("base", 200)], [run("c", 260.001)], { cpuMs: { ratio: 1.3, floor: 50 } }).rows;
      expect(cpuRow(rows)?.regressed).toBe(true);
      expect(renderVerdict(rows, "base", "c")).toContain(
        "ratio 1.3000049999999999 > 1.3, diff +60.000999999999976 ms > +50 ms",
      );
    });

    test("the agent-open restyle pairs of the #4580 run regress on their pairs, under the descriptive limit", () => {
      const pairs = [
        [2187, 2595],
        [2199, 2553],
        [2159, 2139],
        [2187, 2195],
        [2161, 2382],
      ];
      const side = (build: string, at: 0 | 1) =>
        pairs.map((pair, round) =>
          Object.assign(run(build, 0, round), { scenario: "agent-open", restyled: pair[at] ?? null }),
        );
      const rows = compareRuns(side("base", 0), side("c", 1), { restyled: { ratio: 1.1, floor: 50 } }).rows;
      const restyled = rows.find((row) => row.metric === "restyled");
      expect([restyled?.baseline, restyled?.candidate, restyled?.limit]).toEqual([2187, 2382, 2405.7000000000003]);
      expect(restyled?.decision).toMatchObject({
        method: "paired",
        pairs: 5,
        rounds: 5,
        ratio: 1.102267468764461,
        difference: 221,
      });
      expect(rows.filter((row) => row.regressed).map((row) => row.metric)).toEqual(["restyled"]);
      expect(renderVerdict(rows, "base", "c")).toContain(
        "| restyled | 2187 | 2382 | 8.9% | paired 5/5 rounds: ratio 1.102267468764461 > 1.1, diff +221 > +50 | **REGRESSED** |",
      );
    });

    test("from a zero baseline the ratio is infinite, so the floor alone decides", () => {
      const under = compareRuns([run("base", 0)], [run("c", 50)], tight).rows;
      expect(cpuRow(under)?.regressed).toBe(false);
      expect(renderVerdict(under, "base", "c")).toContain("ratio inf > 1.1, diff +50 ms <= +50 ms | ok |");
      expect(cpuRow(compareRuns([run("base", 0)], [run("c", 51)], tight).rows)?.regressed).toBe(true);
    });

    test("every verdict is the one the rule before #4587 gave, over generated rounds", () => {
      let seed = 4587;
      const next = (): number => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        return seed / 2_147_483_648;
      };
      const side = (build: string, offset: number): ScenarioRun[] =>
        Array.from({ length: 1 + Math.floor(next() * 5) }, (_, i) => {
          const pick = next();
          // Tenths as well as whole numbers, so a product like 166.7 x 1.3 lands a rounding off its true value.
          const value = pick < 0.1 ? null : pick < 0.2 ? 0 : Math.round(next() * 4000) / (pick < 0.6 ? 10 : 1);
          return { ...run(build, 0, i + offset), cpuMs: value };
        });
      const checked = Array.from({ length: 5000 }, () => {
        const gate = { ratio: 1 + Math.round(next() * 50) / 100, floor: Math.round(next() * 100) };
        const base = side("base", 0);
        const cand = side("c", next() < 0.15 ? 10 : 0);
        return cpuRow(compareRuns(base, cand, { cpuMs: gate }).rows)?.regressed === before(base, cand, gate);
      });
      expect(checked.every(Boolean)).toBe(true);
    });
  });

  test("a scenario with no baseline run is listed as unmatched instead of ending the comparison", () => {
    const other = { ...run("c", 300), scenario: "agent-open" };
    const verdict = compareRuns([run("base", 300)], [run("c", 310), other], { cpuMs: { ratio: 1.25, floor: 100 } });
    expect(verdict.unmatched).toEqual(["chromium agent-open"]);
    expect(verdict.rows.every((row) => row.scenario === "agents-fling")).toBe(true);
  });
});

test("a misspelled metric or invalid threshold cannot silently disable a comparison", () => {
  expect(() => budgetInput.parse({ gates: { cpums: gates.cpuMs } })).toThrow();
  expect(() => budgetInput.parse({ gates: { cpuMs: { ratio: "bad", floor: 100 } } })).toThrow();
  const budget = budgetInput.parse({ gates });
  const result = compareRuns([run("base", 100)], [run("next", 10000)], budget.gates ?? {});
  expect(result.regressions.map((row) => row.metric)).toEqual(["cpuMs"]);
});

test("a missing CPU sample is null, never a string or an absent field", () => {
  const sample = { ...run("base", 0), cpuMs: null };
  expect(runInput.parse(sample)).toEqual(sample);
  expect(() => runInput.parse({ ...sample, cpuMs: "missing" })).toThrow();
  expect(() => runInput.parse({ ...sample, cpuMs: undefined })).toThrow();
});
