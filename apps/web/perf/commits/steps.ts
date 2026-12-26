import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BenchRun } from "../../bench/render-stats.ts";
import { grepFor } from "../matrix.ts";
import type { ScenarioRun } from "../measure.ts";
import { type Build, REPO } from "./builds.ts";
import { command } from "./command.ts";
import type { IdleReading } from "./idle.probe.ts";
import type { Better, Figure, Round } from "./verdict.ts";

export type Side = keyof Round;
export interface Arm {
  readonly side: Side;
  readonly build: Build;
}

export interface Step {
  readonly name: string;
  readonly rounds: number;
  /** Measures every arm once, in the order given; its files go to `dir`. */
  readonly run: (arms: readonly Arm[], dir: string, scratch: string) => Promise<Round>;
}

const WEB = join(REPO, "apps", "web");
const DESKTOP = join(REPO, "apps", "desktop");
const KIB = 1024;

const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const figure = (path: string, unit: string, better: Better, value: number | null | undefined): Figure => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`no figure for ${path}`);
  return { path, unit, better, value };
};
const roundOf = (figures: (side: Side) => Figure[]): Round => ({
  before: figures("before"),
  after: figures("after"),
  again: figures("again"),
});
const buildFlags = (arms: readonly Arm[]): string[] =>
  arms.flatMap(({ side, build }) => ["--build", `${side}=${build.dist}`]);

type Read = readonly [path: string, scenario: string, unit: string, field: keyof ScenarioRun];

const PHONE: readonly Read[] = [
  ["Key to echo, Latin", "type-latin", "ms", "echoP50Ms"],
  ["Key to echo, Hangul", "type-hangul", "ms", "echoP50Ms"],
  ["Key to its local echo, 150 ms round trip", "type-latin-rtt150", "ms", "keyP50Ms"],
  ["Key to echo, 150 ms round trip", "type-latin-rtt150", "ms", "echoP50Ms"],
  ["Open an agent, INP", "agent-open", "ms", "inpMs"],
  ["Back to the agents, INP", "agent-back", "ms", "inpMs"],
  ["Open a tab from a space, INP", "space-tab-open", "ms", "inpMs"],
  ["Open the palette, INP", "jump-open", "ms", "inpMs"],
  ["Fling the agent list, missed frames", "agents-fling", "frames", "missed60"],
  ["Scroll the keybindings, missed frames", "settings-Keybindings-scroll", "frames", "missed60"],
  ["Paste 10,000 characters", "paste-10k", "ms", "keyP50Ms"],
];
const LOAD: readonly Read[] = [
  ["Cold load to the prompt", "cold-load", "ms", "readyMs"],
  ["Reconnect to the next output", "reconnect", "ms", "readyMs"],
];

const scenarios = (name: string, rounds: number, reads: readonly Read[]): Step => ({
  name,
  rounds,
  run: async (arms, dir) => {
    const grep = grepFor([...new Set(reads.map(([, scenario]) => scenario))]);
    const argv = ["bun", "perf/run.ts", ...buildFlags(arms), "--rounds", "1", "--grep", grep, "--out", dir];
    await command(argv, WEB, {}, join(dir, "log.txt"));
    const runs = json(join(dir, "perf.json")) as ScenarioRun[];
    return roundOf((side) =>
      reads.map(([path, scenario, unit, field]) => {
        const run = runs.find((candidate) => candidate.build === side && candidate.scenario === scenario);
        return figure(path, unit, "lower", run?.[field] as number | null | undefined);
      }),
    );
  },
});

const render = (rounds: number): Step => ({
  name: "render",
  rounds,
  run: async (arms, dir) => {
    await command(["bun", "bench/run.ts", ...buildFlags(arms), "--out", dir], WEB, {}, join(dir, "log.txt"));
    const runs = json(join(dir, "render-bench.json")) as BenchRun[];
    return roundOf((side) => {
      const at = (panes: number): BenchRun | undefined => runs.find((run) => run.build === side && run.panes === panes);
      const drawn = (panes: number): Figure => {
        const bytes = at(panes)?.unpaced.drawnBytesPerSec;
        return figure(`Output flood, ${panes} pane(s)`, "KiB/s", "higher", bytes === undefined ? bytes : bytes / KIB);
      };
      const share = (path: string, value: number | undefined): Figure =>
        figure(path, "%", "lower", value === undefined ? value : value * 100);
      return [
        ...[1, 15, 50].map(drawn),
        share("50 panes streaming, main thread busy", at(50)?.visible.busyShare),
        figure("50 panes streaming, frame p95", "ms", "lower", at(50)?.visible.frameP95),
        share("50 panes in a deselected tab, main thread busy", at(50)?.hidden.busyShare),
      ];
    });
  },
});

interface Memory {
  readonly electron: { readonly rssMB: number };
}
interface Launch {
  readonly label: string;
  readonly launch?: { readonly promptMs: number | null };
  readonly memory1?: Memory;
  readonly memory15?: Memory;
}

const desktop = (rounds: number): Step => ({
  name: "desktop",
  rounds,
  run: async (arms, dir, scratch) => {
    // A screen of its own, whatever this machine shows: a service often names a DISPLAY that is gone.
    const display = ["xvfb-run", "-a", "-s", "-screen 0 1920x1080x24"];
    const apps = arms.flatMap(({ side, build }) => ["--app", `${side}=${build.app}`]);
    const places = ["--state", join(scratch, "desktop", String(Date.now())), "--out", dir];
    const probe = [
      "node",
      "scripts/perf/app-probe.ts",
      ...apps,
      ...places,
      "--rounds",
      "1",
      "--phases",
      "launch,memory",
    ];
    await command([...display, ...probe], DESKTOP, {}, join(dir, "log.txt"));
    const { records } = json(join(dir, "app-probe-s100.json")) as { records: Launch[] };
    return roundOf((side) => {
      const record = records.find(({ label }) => label === side);
      return [
        figure("Desktop launch to the prompt", "ms", "lower", record?.launch?.promptMs),
        figure("Desktop memory, 1 terminal", "MB", "lower", record?.memory1?.electron.rssMB),
        figure("Desktop memory, 15 terminals", "MB", "lower", record?.memory15?.electron.rssMB),
      ];
    });
  },
});

/** Runs `one` for each arm in turn. */
async function eachArm(arms: readonly Arm[], one: (arm: Arm) => Promise<Figure[]>): Promise<Round> {
  const figures = await Array.fromAsync(arms, async (arm) => [arm.side, await one(arm)] as const);
  return roundOf((side) => figures.find(([measured]) => measured === side)?.[1] ?? []);
}

const idle = (rounds: number, seconds: number): Step => ({
  name: "idle",
  rounds,
  run: (arms, dir, scratch) =>
    eachArm(arms, async ({ side, build }) => {
      const out = join(dir, `${side}.json`);
      const env = {
        PERF_IDLE_OUT: out,
        PERF_IDLE_SECONDS: String(seconds),
        PERF_IDLE_ROOT: String(process.pid),
        PERF_IDLE_SCRATCH: scratch,
        PERF_WEB_DIST: build.dist,
        PERF_PLAYWRIGHT_DIR: join(dir, "playwright", side),
      };
      const argv = ["bunx", "playwright", "test", "-c", "perf/playwright.config.ts", "--project", "chromium-phone"];
      await command(argv, WEB, env, join(dir, "log.txt"));
      return (json(out) as IdleReading[]).flatMap(({ terminals, kind, cpuPercent, memoryMB }) => [
        figure(`Idle, ${terminals} terminal(s): ${kind} CPU`, "% of a core", "lower", cpuPercent),
        figure(`Idle, ${terminals} terminal(s): ${kind} memory`, "MB", "lower", memoryMB),
      ]);
    }),
});

const host = (rounds: number, calls: number): Step => ({
  name: "host",
  rounds,
  run: (arms, dir) =>
    eachArm(arms, async ({ side, build }) => {
      const log = join(dir, `${side}.txt`);
      await command(["bun", "apps/host/scripts/bench.ts", String(calls)], build.tree, {}, log);
      const p50 = /^\| via doriface-host \(ws\) \| \d+ \| ([\d.]+) \|/m.exec(readFileSync(log, "utf8"))?.[1];
      return [figure("Round trip through the host", "ms", "lower", p50 === undefined ? p50 : Number(p50))];
    }),
});

/** Every ranked path, or with `short` one round of each: a trial that every step runs, whose numbers do not count. */
export const stepsOf = (short: boolean): Step[] => {
  const rounds = (full: number): number => (short ? 1 : full);
  return [
    scenarios("load", rounds(20), LOAD),
    scenarios("phone", rounds(12), PHONE),
    render(rounds(8)),
    desktop(rounds(10)),
    host(rounds(12), short ? 100 : 500),
    idle(rounds(6), short ? 5 : 40),
  ];
};

export const makeDir = (...parts: readonly string[]): string => {
  const dir = join(...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
};
