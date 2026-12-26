import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, type Value } from "./gh-expression.ts";

// A Windows change can be proven before its merge: the job is started by hand for one commit, alone (#1886).
type Step = { uses?: string; if?: string; run?: string; with?: Record<string, string> };
type Job = { uses?: string; if?: string; strategy?: { matrix: { include: { arch: string }[] } }; steps?: Step[] };
type Workflow = {
  on: Record<string, unknown>;
  permissions?: unknown;
  "cache-mode"?: string;
  jobs: Record<string, Job & { "cache-mode"?: string }>;
};
const read = (file: string): Workflow =>
  Bun.YAML.parse(readFileSync(join(import.meta.dir, "../../.github/workflows", file), "utf8")) as Workflow;
const windows = read("windows-private-state.yml");
const job = windows.jobs["windows-private-state"];
const steps = job?.steps ?? [];
const SHA = "a".repeat(40);

test("started by hand it runs both Windows checks and no other job; no pull request starts it", () => {
  expect(Object.keys(windows.on).toSorted()).toEqual(["workflow_call", "workflow_dispatch"]);
  expect(Object.keys(windows.jobs)).toEqual(["windows-private-state"]);
  expect(job?.if).toBeUndefined();
  expect(job?.strategy?.matrix.include.map(({ arch }) => arch)).toEqual(["x64", "arm64"]);
  expect(read("ci.yml").jobs["windows-private-state"]).toMatchObject({
    uses: "./.github/workflows/windows-private-state.yml",
  });
});

test("it checks out the chosen commit, else the head it was started on", () => {
  const checkout = steps.find(({ uses }) => uses?.startsWith("actions/checkout@"));
  const ref = (commit: string): Value =>
    evaluate(checkout?.with?.["ref"] ?? "", { contexts: { inputs: { commit }, github: { sha: "head" } } });
  expect([ref(SHA), ref("")]).toEqual([SHA, "head"]);
});

test("a chosen commit's code gets a token that only reads, and none for the cache dev reads", () => {
  expect(windows.permissions).toEqual({ contents: "read" });
  expect(
    readFileSync(join(import.meta.dir, "../../.github/workflows/windows-private-state.yml"), "utf8"),
  ).not.toContain("secrets.");
  expect([windows["cache-mode"], job?.["cache-mode"]]).toEqual(["none", undefined]);
});

test.skipIf(process.platform === "win32")("anything but a full SHA is refused before the checkout", () => {
  const first = steps[0];
  const accepts = (commit: string): boolean =>
    Bun.spawnSync(["bash", "-c", first?.run ?? "exit 9"], { env: { ...process.env, COMMIT: commit } }).exitCode === 0;
  expect([SHA, "dev", "a".repeat(39), `${SHA} x`, "refs/pull/7/head"].map(accepts)).toEqual([
    true,
    false,
    false,
    false,
    false,
  ]);
});
