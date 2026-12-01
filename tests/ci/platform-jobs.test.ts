import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, type Value } from "./gh-expression.ts";
import { executableName } from "./support/electron-builder.ts";

type Job = {
  if?: string;
  needs?: string | string[];
  steps?: Array<{ run?: string; env?: Record<string, string> }>;
  "runs-on"?: string;
  strategy?: { matrix?: { include?: Array<{ runner?: string }> } };
};
type Workflow = { on: { push?: { branches?: string[] }; pull_request?: unknown }; jobs: Record<string, Job> };

const ROOT = join(import.meta.dir, "..", "..");
const ci = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")) as Workflow;
const builder = JSON.parse(readFileSync(join(ROOT, "apps", "desktop", "electron-builder.json"), "utf8")) as {
  productName: string;
  executableName?: string;
};

const PLATFORM_RUNNER = /^(windows|macos)-/;

// Desktop, Windows and macOS jobs prove a change once it has merged to dev, never on the pull request itself.
function isPlatformJob(id: string, job: Job): boolean {
  const runners = [job["runs-on"] ?? "", ...(job.strategy?.matrix?.include ?? []).map((row) => row.runner ?? "")];
  return (
    id.startsWith("desktop") || runners.some((runner) => PLATFORM_RUNNER.test(runner) || runner.includes("'macos-"))
  );
}

const platformJobs = Object.entries(ci.jobs).filter(([id, job]) => isPlatformJob(id, job));

const event = (name: string, ref: string): Record<string, Value> => ({ github: { event_name: name, ref } });
const runsOn = (job: Job, contexts: Record<string, Value>): Value =>
  evaluate(job.if ?? "true", { contexts, status: "success" });

// The macOS jobs also run on the nightly schedule, every one of them, whatever the paths (#3166).
test("the desktop, Windows and macOS jobs run on a push to dev, never on a pull request or a merge group", () => {
  expect(ci.on.push?.branches).toEqual(["dev"]);
  expect(platformJobs.map(([id]) => id)).toEqual(
    expect.arrayContaining(["desktop", "desktop-macos", "windows-private-state", "install-macos", "ios"]),
  );
  for (const [id, job] of platformJobs) {
    const runs = {
      push: Boolean(runsOn(job, event("push", "refs/heads/dev"))),
      pullRequest: Boolean(runsOn(job, event("pull_request", "refs/pull/7/merge"))),
      mergeGroup: Boolean(runsOn(job, event("merge_group", "refs/heads/gh-readonly-queue/dev/x"))),
      otherBranch: Boolean(runsOn(job, event("push", "refs/heads/feature"))),
    };
    expect({ id, ...runs }).toEqual({ id, push: true, pullRequest: false, mergeGroup: false, otherBranch: false });
  }
});

// A macOS job whose inputs did not change must not wait for a macOS runner: it runs on Linux and reports success (#3166).
test("each macOS job takes a Mac only when macos-scope says its inputs changed, and runs nightly", () => {
  for (const [id, flag, mac] of [
    ["desktop-macos", "desktop", "macos-latest"],
    ["install-macos", "install", "macos-latest"],
    ["ios", "ios", "macos-15"],
  ] as const) {
    const job = ci.jobs[id];
    if (job === undefined) throw new Error(`missing ${id}`);
    const runner = (value: string): Value =>
      evaluate(job["runs-on"] ?? "", { contexts: { needs: { "macos-scope": { outputs: { [flag]: value } } } } });
    expect({ id, needs: job.needs, changed: runner("true"), unchanged: runner("false") }).toEqual({
      id,
      needs: "macos-scope",
      changed: mac,
      unchanged: "ubuntu-latest",
    });
    expect({ id, nightly: Boolean(runsOn(job, event("schedule", "refs/heads/dev"))) }).toEqual({ id, nightly: true });
  }
});

// electron-builder names the Linux binary executableName, and the macOS bundle and its binary executableName ?? productName.
test("the desktop jobs launch the executable electron-builder.json names", () => {
  const linux = ci.jobs["desktop"]?.steps?.map((step) => step.env?.["DORIFACE_E2E_EXECUTABLE"]).filter(Boolean);
  expect(linux).toEqual(["${{ github.workspace }}/apps/desktop/dist/release/linux-unpacked/" + executableName()]);
  const mac = builder.executableName ?? builder.productName;
  const find =
    ci.jobs["desktop-macos"]?.steps?.find((step) => step.run?.includes("DORIFACE_E2E_EXECUTABLE="))?.run ?? "";
  expect(find).toContain(`-name ${mac}.app `);
  expect(find).toContain(`/Contents/MacOS/${mac}" >> "$GITHUB_ENV"`);
});

test("Check, Relay e2e and Web e2e still run on every pull request that is ready for review", () => {
  expect(ci.on).toHaveProperty("pull_request");
  const ready = {
    github: { event_name: "pull_request", ref: "refs/pull/7/merge", event: { pull_request: { draft: false } } },
  };
  expect({ id: "check", runs: Boolean(runsOn(ci.jobs["check"] ?? {}, ready)) }).toEqual({ id: "check", runs: true });
  // Relay e2e and Web e2e report the sum of their parts, so they run after a failed part: a reporter skipped after it
  // would be reported as a success. Only a draft or a cancelled run skips them (dev-push-queue.test.ts).
  const reporters = { "relay-e2e": "relay-e2e-part", "web-e2e": "web-e2e-shard" };
  for (const [id, part] of Object.entries(reporters)) {
    const job = ci.jobs[id];
    // The reporter also reads the shard plan's "still dev's head" output, to skip a superseded dev run (#3296).
    expect({ id, needs: job?.needs }).toEqual({ id, needs: [part, "shard-plan"] });
    const afterFailedPart = Boolean(evaluate(job?.if ?? "", { contexts: ready, status: "failure" }));
    expect({ id, afterFailedPart }).toEqual({ id, afterFailedPart: true });
    expect({ part, onlyOnPush: /event_name == 'push'/.test(ci.jobs[part]?.if ?? "") }).toEqual({
      part,
      onlyOnPush: false,
    });
  }
});
