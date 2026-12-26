import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { refusal, refusals, REQUIRED } from "../../.github/scripts/release-gate.ts";

const WORKFLOWS = join(import.meta.dir, "..", "..", ".github", "workflows");
const SHA = "a".repeat(40);
const run = (over: object = {}) => ({ id: 7, head_sha: SHA, status: "completed", conclusion: "success", ...over });

test("only a completed, successful run of that very commit clears it", () => {
  expect(refusal("CI", SHA, run())).toBeNull();
  expect(refusal("CI", SHA, undefined)).toContain("no run");
  expect(refusal("CI", SHA, run({ status: "queued", conclusion: null }))).toContain("is queued");
  expect(refusal("CI", SHA, run({ conclusion: "cancelled" }))).toContain("ended cancelled");
  expect(refusal("CI", SHA, run({ head_sha: "b".repeat(40) }))).toContain(`not ${SHA}`);
});

const broken = () => Promise.resolve(new Response("", { status: 403 }));

test("one workflow that is not green refuses the release, and an API error is never a pass", async () => {
  const answer = (fromZero: object[]) => (url: string) =>
    Promise.resolve(Response.json({ workflow_runs: url.includes("/from-zero.yml/") ? fromZero : [run()] }));
  expect(await refusals(SHA, "o/r", "t", answer([run()]))).toEqual([]);
  expect(await refusals(SHA, "o/r", "t", answer([]))).toEqual([`From zero has no run for a dev push of ${SHA}`]);
  await expect(refusals(SHA, "o/r", "t", broken)).rejects.toThrow("403");
});

test("the workflows it reads exist, and a tag push passes the gate before anything is built", () => {
  for (const file of Object.values(REQUIRED)) expect(existsSync(join(WORKFLOWS, file))).toBe(true);
  const { jobs } = Bun.YAML.parse(readFileSync(join(WORKFLOWS, "release.yml"), "utf8")) as {
    jobs: Record<string, { needs?: string | string[]; permissions?: object; steps?: { if?: string; run?: string }[] }>;
  };
  const gate = jobs["version"]?.steps?.find((step) => step.run?.includes("release-gate.ts"));
  expect(gate).toMatchObject({
    if: "github.event_name == 'push'",
    run: 'bun .github/scripts/release-gate.ts "$GITHUB_SHA"',
  });
  expect(jobs["version"]?.permissions).toEqual({ contents: "read", actions: "read" });
  const ungated = Object.entries(jobs).filter(
    ([id, job]) => id !== "version" && ![job.needs ?? []].flat().includes("version"),
  );
  expect(ungated.map(([id]) => id)).toEqual([]);
});
