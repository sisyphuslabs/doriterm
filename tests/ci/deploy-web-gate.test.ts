import { expect, test } from "bun:test";
import { decide, type Facts, stagingFresh } from "../../.github/scripts/deploy-web-gate.ts";

const OLD = "1111111111111111111111111111111111111111";
const HEAD = "2222222222222222222222222222222222222222";

const push: Facts = {
  event: "push",
  ref: "refs/heads/dev",
  production: false,
  pastStaging: false,
  smokeFail: false,
  head: HEAD,
  live: OLD,
  liveIsAncestor: true,
  webChanged: true,
};
const manual: Facts = { ...push, event: "workflow_dispatch", production: true };
const kind = (facts: Facts): string => {
  const decision = decide(facts);
  if (decision.kind !== "deploy") return decision.kind;
  return `deploy ${[decision.staging ? "staging" : "", decision.production ? "production" : ""].filter(Boolean).join("+")}`;
};

// #3296: every dev push is on staging within minutes, whatever CI does with it. #5147: the same run then takes it on.
test("a dev push deploys staging, and is a production candidate only forward and only when the web build changed", () => {
  expect(kind(push)).toBe("deploy staging+production");
  expect(kind({ ...push, live: null })).toBe("deploy staging+production");
  expect(kind({ ...push, live: HEAD })).toBe("deploy staging");
  // #3103: an older commit that gets there after a newer one went live never rolls production back.
  expect(kind({ ...push, liveIsAncestor: false })).toBe("deploy staging");
  expect(kind({ ...push, webChanged: false })).toBe("deploy staging");
});

// A commit that is not ready is not a failure: a refused run went red and paged duty as CI_RED.
test("a manual production run skips, never fails, when it would move production back; another branch is refused", () => {
  expect(kind(manual)).toBe("deploy staging+production");
  expect(kind({ ...manual, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...manual, ref: "refs/heads/feature" })).toBe("refuse");
  expect(kind({ ...manual, production: false })).toBe("deploy staging");
  expect(kind({ ...manual, ref: "refs/heads/feature", production: false })).toBe("refuse");
});

test("a manual run goes past staging only when asked, and never back or without a web change", () => {
  const emergency = { ...manual, pastStaging: true };
  expect(kind(emergency)).toBe("deploy production");
  expect(kind({ ...emergency, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...emergency, production: false })).toBe("deploy staging");
  expect(kind({ ...emergency, smokeFail: true })).toBe("deploy staging");
});

test("a manual run whose staging smoke check fails on purpose never reaches production", () => {
  expect(kind({ ...manual, smokeFail: true })).toBe("deploy staging");
});

// #3296: runs reach the staging lock out of order, so a dev run never puts an older commit over a newer one.
test("under the staging lock a dev commit older than what staging serves is skipped", () => {
  expect(stagingFresh(HEAD, OLD, false)).toBe(true);
  expect(stagingFresh(OLD, HEAD, true)).toBe(false);
  expect(stagingFresh(HEAD, HEAD, false)).toBe(true);
  expect(stagingFresh(HEAD, null, false)).toBe(true);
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
