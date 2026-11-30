import { expect, test } from "bun:test";
import { decide, type Facts } from "../../.github/scripts/deploy-web-gate.ts";

const OLD = "1111111111111111111111111111111111111111";
const HEAD = "2222222222222222222222222222222222222222";

const ciGreenRun: Facts = {
  event: "workflow_run",
  ref: "refs/heads/dev",
  production: false,
  head: HEAD,
  live: OLD,
  ciGreen: true,
  liveIsAncestor: true,
  webChanged: true,
};
const manual: Facts = { ...ciGreenRun, event: "workflow_dispatch", production: true };
const kind = (facts: Facts): string => {
  const decision = decide(facts);
  return decision.kind === "deploy" ? `deploy ${decision.production ? "production" : "staging"}` : decision.kind;
};

test("a green CI run deploys production only forward, and only when the web build changed since what is live", () => {
  expect(kind(ciGreenRun)).toBe("deploy production");
  expect(kind({ ...ciGreenRun, live: null })).toBe("deploy production");
  expect(kind({ ...ciGreenRun, live: HEAD })).toBe("skip");
  // #3103: an older commit's CI that finishes after a newer commit went live never rolls production back.
  expect(kind({ ...ciGreenRun, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...ciGreenRun, webChanged: false })).toBe("skip");
});

// A commit still waiting for CI is not a failure: a refused run went red and paged duty as CI_RED.
test("a manual production run skips, never fails, without green CI for its commit or when it would move production back", () => {
  expect(kind(manual)).toBe("deploy production");
  expect(kind({ ...manual, ciGreen: false })).toBe("skip");
  expect(kind({ ...manual, liveIsAncestor: false })).toBe("skip");
  expect(kind({ ...manual, ref: "refs/heads/feature" })).toBe("refuse");
  expect(kind({ ...manual, ciGreen: false, production: false })).toBe("deploy staging");
  expect(kind({ ...manual, ref: "refs/heads/feature", production: false })).toBe("refuse");
});

test("a labelled pull request deploys staging only, whatever production serves", () => {
  expect(kind({ ...ciGreenRun, event: "pull_request", ciGreen: false, production: true })).toBe("deploy staging");
});
