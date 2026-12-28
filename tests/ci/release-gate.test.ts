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

/** GitHub: the runs a test gives, each with one job, passed, and a commit that holds every release. */
const answers =
  (runs: (url: string) => object[], over: { job?: object; tags?: string[]; lacks?: string } = {}) =>
  (url: string) => {
    const tags = (over.tags ?? ["v1.2.2"]).map((name) => ({ ref: `refs/tags/${name}` }));
    if (url.endsWith("/git/matching-refs/tags/v")) return Promise.resolve(Response.json(tags));
    const [, against] = /\/compare\/(.+)\.\.\./.exec(url) ?? [];
    if (against !== undefined) return Promise.resolve(Response.json({ behind_by: against === over.lacks ? 3 : 0 }));
    const jobs = { total_count: 1, jobs: [{ conclusion: "success" }], ...over.job };
    return Promise.resolve(Response.json(url.includes("/jobs?") ? jobs : { workflow_runs: runs(url) }));
  };

const broken = () => Promise.resolve(new Response("", { status: 403 }));

test("one workflow that is not green refuses the release, and an API error is never a pass", async () => {
  const answer = (fromZero: object[]) => answers((url) => (url.includes("/from-zero.yml/") ? fromZero : [run()]));
  expect(await refusals(SHA, "o/r", "t", "v1.2.3", answer([run()]))).toEqual([]);
  expect(await refusals(SHA, "o/r", "t", "v1.2.3", answer([]))).toEqual([
    `From zero has no run for a dev push of ${SHA}`,
  ]);
  await expect(refusals(SHA, "o/r", "t", "v1.2.3", broken)).rejects.toThrow("403");
});

test("a patch release passes on its own branch's runs by hand, never on another branch's or over a red run of dev", async () => {
  const asked: string[] = [];
  const github = (runs: Record<string, object[]>) =>
    answers((url) => {
      const query = new URL(url).searchParams;
      const from = `${query.get("branch")} ${query.get("event")}`;
      asked.push(`${query.get("head_sha")} ${from}`);
      return runs[from] ?? [];
    });
  const byHand = "release/v1.2.3 workflow_dispatch";
  const none = `no run for a dev push of ${SHA}`;
  expect(await refusals(SHA, "o/r", "t", "v1.2.3", github({ [byHand]: [run()] }))).toEqual([]);
  expect(new Set(asked)).toEqual(new Set([`${SHA} dev push`, `${SHA} ${byHand}`]));
  for (const tag of ["v1.2.4", "v1.2.3-rc.1", ""])
    // oxlint-disable-next-line no-await-in-loop -- one tag after another reads better in a failure
    expect((await refusals(SHA, "o/r", "t", tag, github({ [byHand]: [run()] }))).join()).toContain(none);
  const red = [run({ conclusion: "failure" })];
  expect(await refusals(SHA, "o/r", "t", "v1.2.3", github({ [byHand]: red }))).toHaveLength(2);
  expect(await refusals(SHA, "o/r", "t", "v1.2.3", github({ "dev push": red, [byHand]: [run()] }))).toHaveLength(2);
});

const reasonsFor = (over: Parameters<typeof answers>[1]) =>
  refusals(
    SHA,
    "o/r",
    "t",
    "v1.2.3",
    answers(() => [run()], over),
  );
const reasonsWithout = (last: string, tags: string[]) => reasonsFor({ tags, lacks: last });
const lacking = (last: string) => [`${SHA} does not hold ${last}: merge that tag first`];

test("a successful run with a skipped job, or one with no job listed, does not clear the commit", async () => {
  const jobs = [{ conclusion: "success" }, { conclusion: "skipped" }];
  expect(await reasonsFor({ job: { total_count: 2, jobs } })).toEqual([
    "CI run 7: only 1 of 2 jobs passed",
    "From zero run 7: only 1 of 2 jobs passed",
  ]);
  expect(await reasonsFor({ job: { total_count: 0, jobs: [] } })).toHaveLength(2);
  // More jobs than one answer lists are not taken on trust.
  expect(await reasonsFor({ job: { total_count: 101 } })).toHaveLength(2);
});

test("a commit has to hold the highest version tag beside its own, published or not", async () => {
  expect(await reasonsWithout("v1.2.2", ["v1.2.2"])).toEqual(lacking("v1.2.2"));
  // Its own tag is there already when release.yml asks, and says nothing about the release before it.
  expect(await reasonsWithout("v1.2.2", ["v1.2.2", "v1.2.3"])).toEqual(lacking("v1.2.2"));
  // Versions are numbers: GitHub lists v1.1.99 last, v1.1.158 is the later one.
  expect(await reasonsWithout("v1.1.158", ["v1.1.100", "v1.1.158", "v1.1.99"])).toEqual(lacking("v1.1.158"));
  // A higher tag refuses an older line; a prerelease is no release to hold.
  expect(await reasonsWithout("v1.2.4", ["v1.2.2", "v1.2.4"])).toEqual(lacking("v1.2.4"));
  expect(await reasonsWithout("v1.3.0-rc.1", ["v1.2.2", "v1.3.0-rc.1", "vault"])).toEqual([]);
  await expect(reasonsFor({ tags: ["v1.2.3"] })).rejects.toThrow("no version tag");
});

test("the workflows it reads exist, and a tag push passes the gate before anything is built", () => {
  for (const file of Object.values(REQUIRED)) expect(existsSync(join(WORKFLOWS, file))).toBe(true);
  const { jobs } = Bun.YAML.parse(readFileSync(join(WORKFLOWS, "release.yml"), "utf8")) as {
    jobs: Record<string, { needs?: string | string[]; permissions?: object; steps?: { if?: string; run?: string }[] }>;
  };
  const gate = jobs["version"]?.steps?.find((step) => step.run?.includes("release-gate.ts"));
  expect(gate).toMatchObject({
    if: "github.event_name == 'push'",
    run: 'bun .github/scripts/release-gate.ts "$GITHUB_SHA" "$GITHUB_REF_NAME"',
  });
  expect(jobs["version"]?.permissions).toEqual({ contents: "read", actions: "read" });
  const ungated = Object.entries(jobs).filter(
    ([id, job]) => id !== "version" && ![job.needs ?? []].flat().includes("version"),
  );
  expect(ungated.map(([id]) => id)).toEqual([]);
});
