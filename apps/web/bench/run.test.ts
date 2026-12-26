import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BenchRun } from "./render-stats.ts";

// #3846: CI benches each pane count on a runner of its own and `run.ts --merge` makes one report and one verdict.

const RUN_TS = join(import.meta.dir, "run.ts");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const run = (build: string, panes: number, frameP95 = 20): BenchRun => ({
  build,
  panes,
  visible: {
    frames: 200,
    frameP50: 16.7,
    frameP95,
    frameMax: 40,
    busyShare: 0.3,
    longTasks: 2,
    longTaskMs: 120,
    catchUpMs: 50,
    heapMB: 40,
    domNodes: 5_000,
  },
  hidden: { busyShare: 0.05, showCatchUpMs: 300 },
  unpaced: { drawnBytesPerSec: 2_000_000 },
  prompt: { closeMs: [40, 50, 60] },
});

/** A bench's --out folder holding `runs`, named as render.bench.ts names them. */
function benchOut(root: string, name: string, runs: readonly BenchRun[]): string {
  const dir = join(root, name);
  mkdirSync(join(dir, "runs"), { recursive: true });
  runs.forEach((r, i) =>
    writeFileSync(join(dir, "runs", `render-${r.build}-${r.panes}-${1000 + i}.json`), JSON.stringify(r)),
  );
  return dir;
}

function merge(root: string, args: readonly string[], rounds = 2): { code: number; stderr: string; out: string } {
  const out = join(root, "merged");
  const proc = Bun.spawnSync(["bun", RUN_TS, ...args, "--rounds", String(rounds), "--out", out, "--compare", "v1"], {
    stderr: "pipe",
    stdout: "pipe",
  });
  return { code: proc.exitCode ?? -1, stderr: proc.stderr.toString(), out };
}

const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "render-bench-merge-"));
  dirs.push(dir);
  return dir;
};

test("merges one bench per pane count into one table and one verdict over every pane count", () => {
  const root = scratch();
  const one = benchOut(root, "p1", [run("v1", 1), run("candidate", 1), run("v1", 1), run("candidate", 1)]);
  const fifty = benchOut(root, "p50", [run("v1", 50), run("candidate", 50), run("v1", 50), run("candidate", 50)]);
  const result = merge(root, ["--merge", fifty, "--merge", one]);
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
  const runs = JSON.parse(readFileSync(join(result.out, "render-bench.json"), "utf8")) as BenchRun[];
  expect(runs.map((r) => `${r.build}/${r.panes}`)).toEqual([
    "candidate/1",
    "candidate/1",
    "candidate/50",
    "candidate/50",
    "v1/1",
    "v1/1",
    "v1/50",
    "v1/50",
  ]);
  const report = readFileSync(join(result.out, "render-bench.md"), "utf8");
  expect(report).toContain("## candidate against v1 (2 paired rounds)");
  expect(report).toMatch(/\| 1 \| frameP95 \|/);
  expect(report).toMatch(/\| 50 \| frameP95 \|/);
  expect(report).not.toContain("REGRESSED");
});

test("a regression at one pane count fails the merged verdict", () => {
  const root = scratch();
  const one = benchOut(root, "p1", [run("v1", 1), run("candidate", 1)]);
  const fifty = benchOut(root, "p50", [run("v1", 50, 20), run("candidate", 50, 60)]);
  const result = merge(root, ["--merge", one, "--merge", fifty], 1);
  expect(result.code).toBe(1);
  expect(readFileSync(join(result.out, "render-bench.md"), "utf8")).toMatch(/\| 50 \| frameP95 \|.*REGRESSED/);
});

test("refuses to pool one build's pane count measured on two runners", () => {
  const root = scratch();
  const a = benchOut(root, "a", [run("v1", 50), run("candidate", 50)]);
  const b = benchOut(root, "b", [run("v1", 50), run("candidate", 50)]);
  const result = merge(root, ["--merge", a, "--merge", b]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("both measured");
});

test("refuses folders that hold no runs", () => {
  const root = scratch();
  const empty = benchOut(root, "empty", []);
  const result = merge(root, ["--merge", empty]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("--merge: no runs");
});

test("rejects a baseline and candidate split across runners even with disjoint build labels", () => {
  const root = scratch();
  const a = benchOut(root, "a", [run("v1", 50)]);
  const b = benchOut(root, "b", [run("candidate", 50)]);
  const result = merge(root, ["--merge", a, "--merge", b], 1);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("both measured");
});

test("fails closed on an incomplete shard even when both builds lost one round", () => {
  const root = scratch();
  const dir = benchOut(root, "incomplete", [run("v1", 50), run("candidate", 50)]);
  const result = merge(root, ["--merge", dir]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("expected 2 rounds");
});

test("the merged report keeps the alternating pairs in timestamp order (#3863)", () => {
  const root = scratch();
  const dir = benchOut(root, "alternating", [
    run("v1", 50, 50.1),
    run("candidate", 50, 66.6),
    run("candidate", 50, 66.6),
    run("v1", 50, 66.6),
    run("v1", 50, 50.1),
    run("candidate", 50, 66.6),
    run("candidate", 50, 50.1),
    run("v1", 50, 50.1),
    run("v1", 50, 50.1),
    run("candidate", 50, 50.1),
  ]);
  const result = merge(root, ["--merge", dir], 5);
  expect(result.code).toBe(0);
  const report = readFileSync(join(result.out, "render-bench.md"), "utf8");
  expect(report).toContain("| 50 | frameP95 | 50.100 | 66.600 | 1.000× | ≤ 1.25× | ok |");
});
