import { expect, test } from "bun:test";
import { decide, type Facts, stagingFresh } from "../../.github/scripts/deploy-web-gate.ts";

const OLD = "1111111111111111111111111111111111111111";
const HEAD = "2222222222222222222222222222222222222222";

const ciRun: Facts = {
  event: "workflow_run",
  ref: "refs/heads/dev",
  production: false,
  smokeFail: false,
  head: HEAD,
  live: OLD,
  liveIsAncestor: true,
  webChanged: true,
};
const manual: Facts = { ...ciRun, event: "workflow_dispatch", production: true };
const kind = (facts: Facts): string => {
  const decision = decide(facts);
  if (decision.kind !== "deploy") return decision.kind;
  return `deploy ${[decision.staging ? "staging" : "", decision.production ? "production" : ""].filter(Boolean).join("+")}`;
};

// #3296: CI's run deploys production only, so production never waits behind another commit's staging deploy.
test("CI's run on a dev push is a production candidate only forward, only when the web build changed, and deploys no staging", () => {
  expect(kind(ciRun)).toBe("deploy production");
  expect(kind({ ...ciRun, live: null })).toBe("deploy production");
  expect(kind({ ...ciRun, live: HEAD })).toBe("skip");
  // #3103: an older commit's CI that starts or finishes after a newer commit went live never rolls production back.
  expect(kind({ ...ciRun, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...ciRun, webChanged: false })).toBe("skip");
});

// #3296: every dev push is on staging within minutes, whatever CI does with it.
test("a dev push and a labelled pull request deploy staging only, whatever production serves", () => {
  expect(kind({ ...ciRun, event: "push", liveIsAncestor: false })).toBe("deploy staging");
  expect(kind({ ...ciRun, event: "pull_request", production: true })).toBe("deploy staging");
});

// A commit that is not ready is not a failure: a refused run went red and paged duty as CI_RED.
test("a manual production run skips, never fails, when it would move production back; another branch is refused", () => {
  expect(kind(manual)).toBe("deploy staging+production");
  expect(kind({ ...manual, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...manual, ref: "refs/heads/feature" })).toBe("refuse");
  expect(kind({ ...manual, production: false })).toBe("deploy staging");
  expect(kind({ ...manual, ref: "refs/heads/feature", production: false })).toBe("refuse");
});

test("a manual run whose staging smoke check fails on purpose never reaches production", () => {
  expect(kind({ ...manual, smokeFail: true })).toBe("deploy staging");
});

// #3296: runs reach the staging lock out of order, so a dev run never puts an older commit over a newer one.
test("under the staging lock a dev commit older than what staging serves is skipped; a pull request always deploys", () => {
  expect(stagingFresh("push", HEAD, OLD, false)).toBe(true);
  expect(stagingFresh("push", OLD, HEAD, true)).toBe(false);
  expect(stagingFresh("workflow_dispatch", OLD, HEAD, true)).toBe(false);
  expect(stagingFresh("push", HEAD, HEAD, false)).toBe(true);
  expect(stagingFresh("push", HEAD, null, false)).toBe(true);
  expect(stagingFresh("pull_request", OLD, HEAD, true)).toBe(true);
});

test("a staging commit dev's history does not hold (a pull request's merge) never stops a dev deploy", async () => {
  const dir = (await Bun.$`mktemp -d`.text()).trim();
  const git = (args: string[]) => Bun.$`git -C ${dir} ${args}`.quiet();
  await git(["init", "-q"]);
  await git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);
  const head = (await Bun.$`git -C ${dir} rev-parse HEAD`.text()).trim();
  const unknown = "3333333333333333333333333333333333333333";
  const server = Bun.serve({ port: 0, fetch: () => Response.json({ sha: unknown }) });
  try {
    const out = `${dir}/out`;
    const run = await Bun.$`bun ${import.meta.dir}/../../.github/scripts/deploy-web-gate.ts fresh`
      .cwd(dir)
      .env({
        ...process.env,
        EVENT: "push",
        HEAD_SHA: head,
        ORIGIN: `http://localhost:${server.port}`,
        GITHUB_OUTPUT: out,
      })
      .nothrow()
      .quiet();
    expect(run.exitCode).toBe(0);
    expect(await Bun.file(out).text()).toContain("deploy=true");
  } finally {
    await server.stop(true);
    await Bun.$`rm -rf ${dir}`.quiet();
  }
});
