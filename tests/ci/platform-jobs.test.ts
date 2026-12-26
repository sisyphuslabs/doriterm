import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, type Value } from "./gh-expression.ts";
import { executableName } from "./support/electron-builder.ts";

type Job = {
  if?: string;
  needs?: string | string[];
  steps?: Array<{ run?: string; uses?: string; env?: Record<string, string> }>;
  "runs-on"?: string;
  strategy?: { matrix?: { include?: Array<{ runner?: string }> } };
};
type Workflow = { on: { push?: { branches?: string[] }; pull_request?: unknown }; jobs: Record<string, Job> };

const ROOT = join(import.meta.dir, "..", "..");
const workflow = (file: string): Workflow =>
  Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", file), "utf8")) as Workflow;
const ci = workflow("ci.yml");
// ci.yml says when the Windows job runs; its own workflow says where (#1886).
Object.assign(ci.jobs, {
  "windows-private-state": {
    ...workflow("windows-private-state.yml").jobs["windows-private-state"],
    ...ci.jobs["windows-private-state"],
  },
});
const builder = JSON.parse(readFileSync(join(ROOT, "apps", "desktop", "electron-builder.json"), "utf8")) as {
  productName: string;
  executableName?: string;
};

const PLATFORM_RUNNER = /^(windows|macos)-/;

// Windows and the other macOS jobs prove a change once it has merged to dev; the desktop jobs also run on a ready pull
// request that reaches the desktop app, so a desktop change is launched packaged before it can merge (#3330).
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
const scoped = (contexts: Record<string, Value>, desktop: string): Record<string, Value> => ({
  ...contexts,
  needs: { "macos-scope": { outputs: { desktop, current: "true" } } },
});
const pullRequest = (draft: boolean): Record<string, Value> => ({
  github: { event_name: "pull_request", ref: "refs/pull/7/merge", event: { pull_request: { draft } } },
});

test("the platform jobs run on a push to dev, never on a merge group; only the desktop ones on a ready pull request", () => {
  expect(ci.on.push?.branches).toEqual(["dev"]);
  expect(platformJobs.map(([id]) => id)).toEqual(
    expect.arrayContaining(["desktop", "desktop-macos", "windows-private-state", "install-macos", "ios"]),
  );
  const desktop = new Set(["desktop", "desktop-macos"]);
  for (const [id, job] of platformJobs) {
    const runs = {
      push: Boolean(runsOn(job, scoped(event("push", "refs/heads/dev"), "true"))),
      pullRequest: Boolean(runsOn(job, scoped(pullRequest(false), "true"))),
      draft: Boolean(runsOn(job, scoped(pullRequest(true), "true"))),
      mergeGroup: Boolean(runsOn(job, scoped(event("merge_group", "refs/heads/gh-readonly-queue/dev/x"), "true"))),
      otherBranch: Boolean(runsOn(job, scoped(event("push", "refs/heads/feature"), "true"))),
    };
    expect({ id, ...runs }).toEqual({
      id,
      push: true,
      pullRequest: desktop.has(id),
      draft: false,
      mergeGroup: false,
      otherBranch: false,
    });
  }
  // A ready pull request that does not reach the desktop app runs no Linux Desktop job; Desktop (macOS) runs on Linux
  // there, skips its steps and passes, like a dev push it does not reach (runs-on below).
  const linux = ci.jobs["desktop"];
  if (linux === undefined) throw new Error("missing desktop");
  expect(Boolean(runsOn(linux, scoped(pullRequest(false), "false")))).toBe(false);
});

// A macOS job whose inputs did not change must not wait for a macOS runner: it runs on Linux and reports success (#3166).
test("each macOS job takes a Mac only when macos-scope says its inputs changed, and runs nightly", () => {
  for (const [id, flag, mac] of [
    ["desktop-macos", "desktop", "instabox-macos"],
    ["install-macos", "install", "macos-latest"],
    ["ios", "ios", "macos-15"],
  ] as const) {
    const job = ci.jobs[id];
    if (job === undefined) throw new Error(`missing ${id}`);
    const runner = (value: string): Value =>
      evaluate(job["runs-on"] ?? "", {
        contexts: { ...event("push", "refs/heads/dev"), needs: { "macos-scope": { outputs: { [flag]: value } } } },
      });
    expect({ id, needs: job.needs, changed: runner("true"), unchanged: runner("false") }).toEqual({
      id,
      needs: "macos-scope",
      changed: mac,
      unchanged: "ubuntu-latest",
    });
    expect({ id, nightly: Boolean(runsOn(job, event("schedule", "refs/heads/dev"))) }).toEqual({ id, nightly: true });
    expect({ id, manual: Boolean(runsOn(job, event("workflow_dispatch", "refs/heads/dev"))) }).toEqual({
      id,
      manual: true,
    });
  }
});

test("only internal events and same-repository team PRs can select the InstaBox Mac", () => {
  const expression = ci.jobs["desktop-macos"]?.["runs-on"] ?? "";
  const repository = "org/project";
  const select = (github: Value, desktop = "true") => evaluate(expression, { contexts: scoped({ github }, desktop) });
  for (const event_name of ["push", "schedule", "workflow_dispatch"]) {
    expect(select({ event_name })).toBe("instabox-macos");
  }
  const pr = (full_name: string | null, author_association: string | null) => ({
    event_name: "pull_request",
    repository,
    event: { pull_request: { head: { repo: { full_name } }, author_association } },
  });
  for (const role of ["OWNER", "MEMBER"]) {
    expect(select(pr(repository, role))).toBe("instabox-macos");
    expect(select(pr("fork/project", role))).toBe("macos-latest");
    expect(select(pr(null, role))).toBe("macos-latest");
  }
  for (const role of ["COLLABORATOR", "CONTRIBUTOR", "NONE", null]) {
    expect(select(pr(repository, role))).toBe("macos-latest");
  }
  expect(select({ event_name: "pull_request" })).toBe("macos-latest");
  expect(select({})).toBe("macos-latest");
  expect(select(pr("fork/project", "NONE"), "false")).toBe("ubuntu-latest");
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

// A phone app leaves this repository only through a store upload somebody decided on (#708), never as a job's leftover.
test("no job that builds the iOS or Android app uploads anything", () => {
  const dir = join(ROOT, ".github", "workflows");
  const files = readdirSync(dir).filter((name) => name.endsWith(".yml"));
  const building = files.flatMap((name) => {
    const { jobs } = Bun.YAML.parse(readFileSync(join(dir, name), "utf8")) as Workflow;
    return Object.entries(jobs).flatMap(([id, { steps = [] }]) =>
      steps.some(({ run }) => /apps\/mobile|gradlew|iphone(os|simulator)/.test(run ?? "")) ? [{ id, steps }] : [],
    );
  });
  expect(building.map(({ id }) => id)).toEqual(expect.arrayContaining(["android", "ios"]));
  for (const { id, steps } of building) {
    const uploads = steps.filter(({ run, uses }) =>
      /upload|gh release|altool|notarytool|fastlane|wrangler|curl .*(-T|-F|--data)/.test(`${uses ?? ""} ${run ?? ""}`),
    );
    expect({ id, uploads }).toEqual({ id, uploads: [] });
  }
});
