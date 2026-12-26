import { expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { evaluate, type Value } from "./gh-expression.ts";
import { finalState } from "../../.github/scripts/deploy-record.ts";
import { cspSentryOrigin } from "../../apps/web/src/build/csp-sentry-origin.ts";
import { cspAdmits } from "../../apps/desktop/test/csp-source.ts";

type Step = {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, string | number>;
  env?: Record<string, string>;
};
type Concurrency = { group: string; "cancel-in-progress"?: string | boolean; queue?: string };
type Job = {
  needs?: string | string[];
  if?: string;
  concurrency?: Concurrency;
  env?: Record<string, string>;
  steps: Step[];
};
type Workflow = {
  on: Record<string, { workflows?: string[]; types?: string[]; branches?: string[] } | null>;
  concurrency: Concurrency;
  jobs: Record<string, Job>;
};
type Route = { pattern: string; zone_id?: string; custom_domain?: boolean };
type Assets = { directory: string; binding?: string; not_found_handling?: string; run_worker_first?: string[] };
type Wrangler = {
  main?: string;
  assets: Assets;
  routes: Route[];
  env: { staging: { assets: Assets; routes: Route[] } };
};

const ROOT = join(import.meta.dir, "..", "..");
const workflow = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "deploy-web.yml"), "utf8")) as Workflow;
const prWorkflow = Bun.YAML.parse(
  readFileSync(join(ROOT, ".github", "workflows", "deploy-web-pr.yml"), "utf8"),
) as Workflow;
const wrangler = Bun.JSONC.parse(readFileSync(join(ROOT, "apps", "web", "wrangler.jsonc"), "utf8")) as Wrangler;

const runs = (job: Job): string[] => job.steps.flatMap((step) => (step.run === undefined ? [] : [step.run]));

/** The github and inputs contexts of one event that starts this workflow. */
type Event = { github: Record<string, Value>; inputs?: Record<string, Value> };
const push: Event = {
  github: { event_name: "push", ref: "refs/heads/dev", run_id: 104, sha: "fedc", repository: "sisyphuslabs/doriterm" },
};
const dispatch = (ref: string, production: boolean, past_staging = false): Event => ({
  github: { event_name: "workflow_dispatch", ref, run_id: 103 },
  inputs: { production, past_staging },
});
/** A group as the server fills it in: one expression, or text with expressions inside. */
const filled = (text: string, event: Event): Value =>
  text.trim().startsWith("${{") && text.trim().endsWith("}}") && text.indexOf("${{", 3) === -1
    ? evaluate(text, { contexts: event })
    : text.replace(/\$\{\{([\s\S]*?)\}\}/g, (expression) => String(evaluate(expression, { contexts: event })));
const group = (event: Event): Value => filled(workflow.concurrency.group, event);
const cancels = (event: Event): Value =>
  evaluate(String(workflow.concurrency["cancel-in-progress"]), { contexts: event });

// #3296: runs do not wait for each other at the run level, so a run waiting for CI's Check never holds up a newer
// commit; staging and production each have a group of their own below.
test("no dev run waits behind or cancels another run", () => {
  for (const event of [push, dispatch("refs/heads/dev", true)]) {
    expect([group(event), cancels(event)]).toEqual([`deploy-web-run-${String(event.github["run_id"])}`, false]);
  }
});

// #929, #1143: probe-web.ts wants this build's index.html byte for byte, so a second staging deploy before the probe
// ends fails it, or passes it on the other run's build: one group for every run. The newest wins (#3296): one deploy
// runs, the newest waits and a newer one replaces it; this group never cancels the running deploy. A labelled pull
// request's staging job (deploy-web-pr.yml) takes the same lock. On 12-01 a queue that kept every waiting deploy held 7
// behind one that waited for a runner.
test("every run deploys and probes staging in one group, where the newest waiting deploy wins and the group cancels none running", () => {
  const { staging } = workflow.jobs;
  if (staging?.concurrency === undefined) throw new Error("deploy-web.yml's staging job has no concurrency group");
  const { concurrency } = staging;
  const events = [push, dispatch("refs/heads/dev", true), dispatch("refs/heads/dev", false)];
  const groups = events.map((event) => evaluate(concurrency.group, { contexts: event }));
  expect(new Set(groups).size).toBe(1);
  // A pull request's staging job takes the same lock, never cancels the deploy holding it, and builds outside it.
  expect(prWorkflow.jobs["staging"]?.concurrency).toEqual({
    group: staging.concurrency.group,
    "cancel-in-progress": false,
  });
  expect(prWorkflow.jobs["staging"]?.steps.some((step) => step.run?.includes("bun install"))).toBe(false);
  expect(prWorkflow.jobs["build"]?.concurrency).toBeUndefined();
  expect(groups).not.toContain(group(push));
  expect(concurrency.queue).toBeUndefined();
  for (const event of events) {
    expect(evaluate(String(concurrency["cancel-in-progress"] ?? false), { contexts: event })).toBe(false);
  }
});

// #5147: one run takes one build to staging and then to production. A second run per commit, started by CI's events, built
// it again, and could cancel the first one's staging and go on to production all the same (#5144).
test("only a dev push or a person starts this workflow, once per push, and no job of it can cancel another run's", () => {
  expect(Object.keys(workflow.on).toSorted()).toEqual(["push", "workflow_dispatch"]);
  expect(workflow.on["push"]).toEqual({ branches: ["dev"] });
  const { gate } = workflow.jobs;
  expect(gate?.if).toBeUndefined();
  const decide = gate?.steps.find((step) => step.run === "bun .github/scripts/deploy-web-gate.ts");
  expect(decide?.env?.["HEAD_SHA"]).toBe("${{ github.sha }}");
  const grouped = Object.entries(workflow.jobs).filter(([, job]) => job.concurrency !== undefined);
  expect(grouped.map(([id]) => id)).toEqual(["staging", "production"]);
  for (const [id, job] of grouped)
    expect({ id, cancels: job.concurrency?.["cancel-in-progress"] }).toEqual({ id, cancels: false });
});

// #3296, #5173: production waits for CI's Check and Web e2e on its own commit, never for the relay or platform jobs.
test("the check job waits for CI's jobs on the gate's commit", () => {
  const { check } = workflow.jobs;
  if (check === undefined) throw new Error("deploy-web.yml lacks a check job");
  expect(check.needs).toBe("gate");
  expect(check.if).toBe("needs.gate.outputs.production == 'true'");
  const wait = check.steps.find((step) => step.run === "bun .github/scripts/deploy-web-check.ts");
  expect(wait?.env?.["HEAD_SHA"]).toBe("${{ needs.gate.outputs.sha }}");
  expect((check as Job & { permissions?: Record<string, string> }).permissions).toEqual({
    contents: "read",
    actions: "read",
  });
});

test("every job works on the run's own commit, the report on dev's scripts, and the build names that commit", () => {
  const ref = (name: string): unknown =>
    workflow.jobs[name]?.steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.["ref"];
  for (const name of ["gate", "check", "build", "staging", "production"])
    expect({ name, ref: ref(name) }).toEqual({ name, ref: undefined });
  expect(ref("staging-report")).toBe("dev");
  const build = workflow.jobs["build"]?.steps.find((step) => step.name === "Build apps/web");
  expect(build?.env?.["DORIFACE_BUILD_COMMIT"]).toBe("${{ needs.gate.outputs.sha }}");
  // The build then labels itself -dev (vite.config.ts); a version set here would override that (#4697).
  expect(build?.env).not.toHaveProperty("DORIFACE_BUILD_VERSION");
  expect(workflow.jobs["build"]?.needs).toBe("gate");
  expect(workflow.jobs["staging"]?.needs).toEqual(["gate", "build"]);
  expect(workflow.jobs["staging"]?.if).toBe("needs.gate.outputs.staging == 'true'");
});

// #3296: runs reach the staging lock out of order; the fresh step decides, under the lock, whether this one deploys.
test("staging decides under its lock whether its commit is newer than what staging serves, and deploys only then", () => {
  const staging = workflow.jobs["staging"];
  if (staging === undefined) throw new Error("deploy-web.yml lacks staging");
  const at = (id: string): number => staging.steps.findIndex((step) => step.id === id);
  expect(staging.steps[at("fresh")]?.run).toBe("bun .github/scripts/deploy-web-gate.ts fresh");
  expect(at("fresh")).toBeLessThan(at("before"));
  for (const id of ["before", "deploy"]) {
    expect({ id, if: staging.steps[at(id)]?.if }).toEqual({ id, if: "steps.fresh.outputs.deploy == 'true'" });
  }
  const target = staging.steps[at("deploy") - 1];
  expect(target?.if).toBe("steps.fresh.outputs.deploy == 'true'");
  expect(staging.steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.["fetch-depth"]).toBe(0);
});

/** An if: as GitHub runs it: without a status function it holds only while every earlier step succeeded. */
const withStatus = (condition: string | undefined): string => {
  const bare = (condition ?? "").replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").trim();
  if (bare === "") return "success()";
  return /\b(?:always|cancelled|failure|success)\(\)/.test(bare) ? bare : `success() && (${bare})`;
};

/** How the jobs before production ended. */
interface Before {
  readonly gate?: string;
  readonly passed?: string;
  readonly build?: string;
  readonly sentry?: string;
  readonly staging?: string;
  /** The outcome of staging's deploy step: "skipped" when staging served a newer commit. */
  readonly deployed?: string;
}
const needsOf = ({
  gate = "true",
  passed = "true",
  build = "success",
  sentry = "success",
  staging = "success",
  deployed = "success",
}: Before) => ({
  gate: { result: "success", outputs: { staging: "true", production: gate } },
  check: { result: "success", outputs: { passed } },
  build: { result: build, outputs: {} },
  sentry: { result: sentry, outputs: {} },
  staging: { result: staging, outputs: { deployed } },
});

// #5147: on 12-23 production got 746171e8c while its staging deploy had been cancelled. Production takes the build this
// run put on staging, once staging passed its smoke check and CI's Check passed.
test("production deploys only from dev, and only a build that passed staging, unless a person goes past it", () => {
  const { staging, production } = workflow.jobs;
  if (staging === undefined || production === undefined) throw new Error("deploy-web.yml lacks a job");
  // sentry: production waits for the source maps, as it waited for the build's own upload (#3832).
  expect(production.needs).toEqual(["gate", "check", "build", "sentry", "staging"]);
  const builds = (toStaging: string, toProduction: string): Value =>
    evaluate(workflow.jobs["build"]?.if ?? "", {
      contexts: { needs: { gate: { outputs: { staging: toStaging, production: toProduction } } } },
    });
  expect([builds("true", "false"), builds("false", "true"), builds("false", "false")]).toEqual([true, true, false]);
  const deploys = (
    event: Event,
    before: Before = {},
    status: "success" | "failure" | "cancelled" = "success",
  ): boolean =>
    Boolean(
      evaluate(withStatus(production.if), { contexts: { inputs: {}, ...event, needs: needsOf(before) }, status }),
    );
  const byHand = dispatch("refs/heads/dev", true);
  for (const event of [push, byHand]) {
    expect(deploys(event)).toBe(true);
    for (const missed of ["failure", "cancelled", "skipped"])
      expect({
        missed,
        deploys: deploys(event, { staging: missed, deployed: "" }, missed === "failure" ? "failure" : "success"),
      }).toEqual({ missed, deploys: false });
    // Deployed, but its smoke check failed; and a staging job that found a newer commit there.
    expect(deploys(event, { staging: "failure" }, "failure")).toBe(false);
    expect(deploys(event, { deployed: "skipped" })).toBe(false);
  }
  expect(deploys(push, { passed: "false" })).toBe(false);
  expect(deploys(push, { gate: "false" })).toBe(false);
  expect(deploys(push, { sentry: "failure" }, "failure")).toBe(false);
  expect(deploys(push, {}, "cancelled")).toBe(false);
  expect(deploys(dispatch("refs/heads/feature", true))).toBe(false);
  // The emergency: past staging, never past CI's Check or a failed build.
  const emergency = dispatch("refs/heads/dev", true, true);
  expect(deploys(emergency, { staging: "skipped", deployed: "" })).toBe(true);
  expect(deploys(emergency, { staging: "skipped", deployed: "", passed: "false" })).toBe(false);
  expect(deploys(emergency, { staging: "skipped", deployed: "", build: "failure" }, "failure")).toBe(false);
  const written = production.steps.find(
    (step) => step.run === "bun .github/scripts/deploy-web-rollback.ts past-staging",
  );
  const writes = (event: Event, outcome: string, status: "success" | "failure" = "success"): boolean =>
    Boolean(
      evaluate(withStatus(written?.if), { contexts: { inputs: {}, ...event, steps: { deploy: { outcome } } }, status }),
    );
  // Last of all steps: the rollback acts on any failure before it, so an issue that cannot be opened undoes no deploy.
  expect(production.steps.at(-1)).toBe(written);
  // Also when the readback then failed: users had it for a moment.
  expect([writes(emergency, "success"), writes(emergency, "success", "failure")]).toEqual([true, true]);
  expect([writes(emergency, "skipped"), writes(byHand, "success"), writes(push, "success")]).toEqual([
    false,
    false,
    false,
  ]);
  // One deploy at a time, and none that waits is replaced: an older commit's late Check must not cost a newer its turn.
  expect(production.concurrency).toEqual({ group: "deploy-web-production", "cancel-in-progress": false, queue: "max" });
  expect(production.steps.filter((step) => step.run?.includes("probe-web.ts")).map((step) => step.name)).toEqual([
    "Read back production (app.doriterm.com)",
    "Read back production (doriface.omo.dev)",
  ]);
  // The readback asserts build.json's sha is the commit the gate passed, so a host serving another build fails it.
  for (const step of production.steps.filter((s) => s.run?.includes("probe-web.ts"))) {
    expect({ step: step.name, sha: step.env?.["EXPECTED_SHA"] }).toEqual({
      step: step.name,
      sha: "${{ needs.gate.outputs.sha }}",
    });
  }
  expect(runs(staging).slice(-5, -2)).toEqual([
    "bun .github/scripts/deploy-wrangler.ts deploy",
    "bun .github/scripts/probe-web.ts https://staging.app.doriterm.com",
    "bun .github/scripts/probe-web.ts https://doriface-staging.omo.dev",
  ]);
  expect([staging.env?.["DEPLOY_ENV"], production.env?.["DEPLOY_ENV"]]).toEqual(["staging", ""]);
  expect(production.env?.["DEPLOY_HOSTS"]).toBe("app.doriterm.com doriface.omo.dev");
  expect(runs(production).slice(5, -4)).toEqual([
    "bun .github/scripts/deploy-wrangler.ts deploy",
    "bun .github/scripts/probe-web.ts https://app.doriterm.com",
    "bun .github/scripts/probe-web.ts https://doriface.omo.dev",
  ]);
  // Under the production lock the gate decides again, so a commit older than what went live meanwhile is skipped; only
  // the check of the build job's bytes comes before it (#3832).
  expect(runs(production)[0]).toContain("sha256sum --check --strict");
  expect(runs(production)[1]).toBe("bun .github/scripts/deploy-web-gate.ts");
  for (const step of production.steps.filter((s) => s.id === "deploy")) {
    expect(step.if).toBe("steps.recheck.outputs.production == 'true'");
  }
  expect(production.steps.some((step) => step.uses?.startsWith("actions/download-artifact"))).toBe(true);
});

// #929: a deploy that failed leaves nothing new to probe; each probe retries for minutes, so probing then only burns time.
test("each host is probed only after that job's deploy succeeded, and a failed probe does not skip the next host", () => {
  for (const job of [workflow.jobs["staging"], workflow.jobs["production"]]) {
    if (job === undefined) throw new Error("deploy-web.yml lacks a deploy job");
    const deploy = job.steps.findIndex((step) => step.run === "bun .github/scripts/deploy-wrangler.ts deploy");
    const deployId = job.steps[deploy]?.id;
    const probes = job.steps.slice(deploy + 1).filter((step) => step.run?.includes("probe-web.ts"));
    expect(probes.length).toBe(2);
    const probed = (outcome: string, status: "success" | "failure"): boolean[] =>
      probes.map((probe) =>
        Boolean(
          evaluate(withStatus(probe.if), {
            contexts: { steps: deployId === undefined ? {} : { [deployId]: { outcome } } },
            status,
          }),
        ),
      );
    expect(probed("failure", "failure")).toEqual([false, false]);
    expect(probed("success", "failure")).toEqual([false, true]);
    expect(probed("success", "success")).toEqual([true, true]);
  }
});

// #3296: a red is handled after the fact, so a failed smoke check puts the previous version back and opens an issue.
const rollbackReport = (job: Job | undefined): Step | undefined =>
  job?.steps.find((step) => step.run === "bun .github/scripts/deploy-web-rollback.ts rolled-back");

test("a smoke check that fails after a deploy rolls that environment back to the version recorded before it, and reports", () => {
  for (const [name, env] of [
    ["staging", "staging"],
    ["production", ""],
  ] as const) {
    const job = workflow.jobs[name];
    if (job === undefined) throw new Error(`deploy-web.yml lacks ${name}`);
    const index = (predicate: (step: Step) => boolean): number => job.steps.findIndex(predicate);
    const before = index((step) => step.id === "before");
    const deploy = index((step) => step.id === "deploy");
    const rollback = index((step) => step.id === "rollback");
    expect({ name, order: before < deploy && deploy < rollback }).toEqual({ name, order: true });
    expect(job.steps[before]?.run).toBe("bun .github/scripts/deploy-web-rollback.ts before");
    expect(job.env?.["DEPLOY_ENV"]).toBe(env);
    expect(job.steps[rollback]?.run).toStartWith('bun .github/scripts/deploy-wrangler.ts rollback "$VERSION" -y');
    const ran = (status: "success" | "failure", deployed: string, version: string): boolean =>
      Boolean(
        evaluate(withStatus(job.steps[rollback]?.if), {
          contexts: { steps: { deploy: { outcome: deployed }, before: { outputs: { version } } } },
          status,
        }),
      );
    expect(ran("failure", "success", "v1")).toBe(true);
    expect(ran("success", "success", "v1")).toBe(false);
    expect(ran("failure", "failure", "v1")).toBe(false);
    expect(ran("failure", "success", "")).toBe(false);
  }
  // Every host the smoke check probes must name the previous commit again before the rollback counts.
  expect(rollbackReport(workflow.jobs["staging-report"])?.env?.["ORIGINS"]).toBe(
    "https://staging.app.doriterm.com https://doriface-staging.omo.dev",
  );
  expect(rollbackReport(workflow.jobs["production"])?.env?.["ORIGINS"]).toBe(
    "https://app.doriterm.com https://doriface.omo.dev",
  );
  expect(rollbackReport(workflow.jobs["staging"])).toBeUndefined();
  const productionReport = rollbackReport(workflow.jobs["production"]);
  const reported = (status: "success" | "failure", deployed: string): boolean =>
    Boolean(
      evaluate(withStatus(productionReport?.if), { contexts: { steps: { deploy: { outcome: deployed } } }, status }),
    );
  expect(reported("failure", "success")).toBe(true);
  expect(reported("success", "success")).toBe(false);
  expect(reported("failure", "failure")).toBe(false);
  const probe = workflow.jobs["staging"]?.steps.find(
    (step) => step.name === "Probe staging (staging.app.doriterm.com)",
  );
  const forced = (smokeFail: boolean): Value =>
    evaluate(probe?.env?.["EXPECTED_SHA"] ?? "", { contexts: { inputs: { smoke_fail: smokeFail } } });
  expect(forced(true)).toBe("0000000000000000000000000000000000000000");
  expect(forced(false)).toBe("");
});

// A labelled pull request's own code runs in the staging job, so only the report job, on dev's code, may open issues.
test("the staging job's token can only read and record its deployment; its report job, on dev's scripts, tells of every commit staging missed", () => {
  type Permissioned = Job & { permissions?: Record<string, string> };
  const staging = workflow.jobs["staging"] as Permissioned | undefined;
  const report = workflow.jobs["staging-report"] as Permissioned | undefined;
  expect(staging?.permissions).toEqual({ contents: "read", deployments: "write" });
  expect(report?.permissions).toEqual({ contents: "read", issues: "write" });
  expect(report?.needs).toEqual(["gate", "build", "staging"]);
  expect(report?.steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.["ref"]).toBe("dev");
  type Result = "success" | "failure" | "cancelled" | "skipped";
  /** The report steps that run after staging ended `staging`, its deploy step `deployed`. */
  const reports = (
    staged: Result,
    deployed: string,
    gate: Result = "success",
    production = "true",
    event = push,
  ): string[] => {
    const contexts = {
      ...event,
      needs: {
        gate: { result: gate, outputs: gate === "success" ? { staging: "true", production } : {} },
        build: { result: "success", outputs: {} },
        staging: { result: staged, outputs: { deployed } },
      },
    };
    const status = staged === "failure" || gate === "failure" ? "failure" : "success";
    if (!evaluate(withStatus(report?.if), { contexts, status })) return [];
    return (report?.steps ?? [])
      .filter((step) => step.run?.includes("deploy-web-rollback.ts"))
      .filter((step) => evaluate(withStatus(step.if), { contexts, status: "success" }))
      .map((step) => step.run?.split(" ").at(-1) ?? "");
  };
  expect(reports("success", "success")).toEqual([]);
  expect(reports("success", "skipped")).toEqual([]);
  expect(reports("failure", "success")).toEqual(["rolled-back"]);
  expect(reports("failure", "failure")).toEqual(["missed"]);
  expect(reports("cancelled", "")).toEqual(["missed"]);
  expect(reports("skipped", "")).toEqual(["missed"]);
  expect(reports("skipped", "", "cancelled")).toEqual(["missed"]);
  // Nothing of the web changed: production needs nothing of this commit. A run on another branch is refused at the gate.
  expect(reports("cancelled", "", "success", "false")).toEqual([]);
  expect(reports("skipped", "", "failure", "true", dispatch("refs/heads/feature", true))).toEqual([]);
});

// #3043: the uptime check reads /healthz, which must be the Worker's answer on every host, not the SPA shell; so must
// /storage-mark, the paired-device marker (#3114).
test("app.doriterm.com and the omo.dev host each serve the build with the SPA fallback; /healthz and /storage-mark run the Worker", () => {
  expect(wrangler.main).toBe("src/worker.ts");
  const DORITERM_ZONE = "79ae74d5937b2858a42f6261887e436e";
  expect(wrangler.routes).toEqual([
    { pattern: "app.doriterm.com", zone_id: DORITERM_ZONE, custom_domain: true },
    { pattern: "doriface.omo.dev", custom_domain: true },
  ]);
  expect(wrangler.env.staging.routes).toEqual([
    { pattern: "staging.app.doriterm.com", zone_id: DORITERM_ZONE, custom_domain: true },
    { pattern: "doriface-staging.omo.dev", custom_domain: true },
  ]);
  for (const assets of [wrangler.assets, wrangler.env.staging.assets]) {
    expect(assets).toEqual({
      directory: "./dist",
      binding: "ASSETS",
      not_found_handling: "none",
      run_worker_first: ["/healthz", "/storage-mark"],
    });
  }
});

test("every page runs only this origin's scripts and connects only to this origin, the relay, Soniox's real-time hosts and the telemetry collector", async () => {
  const headersFile = readFileSync(join(ROOT, "apps", "web", "public", "_headers"), "utf8");
  const policy = /^\/\*\n(?:  .*\n)*?  Content-Security-Policy: (.+)$/m.exec(headersFile)?.[1] ?? "";
  const directives = new Map(
    policy.split(";").map((part) => {
      const [name = "", ...sources] = part.trim().split(/\s+/);
      return [name, sources] as const;
    }),
  );
  expect(directives.get("default-src")).toEqual(["'none'"]);
  expect(directives.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  expect(directives.get("connect-src")).toEqual([
    "'self'",
    "https://relay-doriface.omo.dev",
    "wss://relay-doriface.omo.dev",
    "wss://relay-doriface.omo.dev:8443",
    "wss://relay-doriface.omo.dev:2053",
    "wss://*.soniox.com",
    "https://t.omo.dev",
  ]);
  expect(directives.get("style-src")).toEqual(["'self'", `'sha256-${await baseUiScrollbarStyleHash()}'`]);
  // A viewer shows the bytes it read from a machine as a blob: URL (an image, a Markdown file's pictures), as the desktop app's policy allows.
  expect(directives.get("img-src")).toEqual(["'self'", "blob:"]);
  expect(directives.get("font-src")).toEqual(["'self'", "data:"]);
  for (const name of ["frame-ancestors", "base-uri", "form-action", "object-src"]) {
    expect(directives.get(name)).toEqual(["'none'"]);
  }
  expect(policy).not.toContain("'unsafe-eval'");
  expect(policy).not.toContain("'unsafe-inline'");
});

/**
 * The CSP hash of the <style> @base-ui/react renders to hide scrollbars: the element it renders, from the ESM build the
 * web bundle imports, so the hash follows what ships rather than a reading of its source.
 */
async function baseUiScrollbarStyleHash(): Promise<string> {
  const root = dirname(Bun.resolveSync("@base-ui/react/scroll-area", join(ROOT, "packages", "ui")));
  const styles: unknown = await import(join(root, "..", "utils", "styles.mjs"));
  const element: unknown = Reflect.get(Reflect.get(Object(styles), "styleDisableScrollbar"), "getElement")(undefined);
  const css: unknown = Reflect.get(Reflect.get(Object(element), "props"), "children");
  if (typeof css !== "string") throw new Error("@base-ui/react's scrollbar style is no longer one string");
  return new Bun.CryptoHasher("sha256").update(css).digest("base64");
}

/** One page's meta tag content: apps/<page>/index.html, <meta property|name="<key>">. */
const metaOf = (page: string, key: string): string | undefined =>
  new RegExp(`<meta (?:property|name)="${key}" content="([^"]+)"`).exec(
    readFileSync(join(ROOT, "apps", page, "index.html"), "utf8"),
  )?.[1];

test("both sites preview with one card at a URL that changes with the card, so crawlers refetch it", () => {
  const card = readFileSync(join(ROOT, "apps", "landing", "public", "og.png"));
  const hash = new Bun.CryptoHasher("sha256").update(card).digest("hex").slice(0, 8);
  // A new card needs this query in both index.html files; crawlers cache the image by its URL.
  const url = `https://doriterm.com/og.png?v=${hash}`;
  for (const page of ["landing", "web"]) {
    expect(metaOf(page, "og:image")).toBe(url);
    expect(metaOf(page, "twitter:image")).toBe(url);
    expect(metaOf(page, "og:title")).toBe("Doriterm: Your devices. One terminal.");
  }
  // The GitHub social preview is uploaded from this copy, so the repo and the sites show one card.
  expect(readFileSync(join(ROOT, ".github", "social-preview.png")).equals(card)).toBe(true);
});

type RunsOnJob = Job & { "runs-on"?: string };
/** Where one job runs for one event, with the two repository variables that move jobs off hosted runners. */
const runsOn = (id: string, event: Event, vars: Record<string, Value>): Value => {
  const value = String((workflow.jobs[id] as RunsOnJob | undefined)?.["runs-on"] ?? "");
  if (!value.trim().startsWith("${{")) return value;
  return evaluate(value, { contexts: { ...event, github: { run_attempt: 1, ...event.github, run_id: 9 }, vars } });
};

// #3296 moved the deploy jobs off hosted runners when hosted queues held production for hours; #3832 puts the jobs that
// hold a key (staging and production: the Cloudflare token; sentry: the Sentry token) back on GitHub's runners, with no
// install or build in them, whatever the variables say. The gate, check and build hold no secret and run on E2B behind
// their own switch. A pull request never reaches this workflow.
test("the key jobs always run on GitHub's runners; gate, check and build ask for E2B behind their own switch", () => {
  const on = { DORITERM_DEPLOY_RUNNER: "on", DORITERM_DEPLOY_E2B: "on" };
  for (const event of [push, dispatch("refs/heads/dev", true)]) {
    for (const id of ["staging", "production", "sentry"]) {
      expect({ id, on: runsOn(id, event, on), off: runsOn(id, event, {}) }).toEqual({
        id,
        on: "ubuntu-latest",
        off: "ubuntu-latest",
      });
    }
    for (const id of ["gate", "check", "build"]) {
      // CI's own E2B switch does not move these jobs (it is on while theirs is unset); theirs set to "off" keeps them hosted.
      expect(runsOn(id, event, { DORITERM_DEPLOY_E2B: "off", DORITERM_CI_E2B: "on" })).toBe("ubuntu-latest");
      expect({ id, on: runsOn(id, event, on), off: runsOn(id, event, { DORITERM_CI_E2B: "on" }) }).toEqual({
        id,
        on: ["self-hosted", "e2b", "linux", "x64", "8c", `doriterm-ci-9-deploy-${id}`],
        off: "ubuntu-latest",
      });
      // No dispatcher serves a re-run attempt (`requested` is not sent for one), so a re-run stays hosted (#3687).
      const rerun = { ...event, github: { ...event.github, run_attempt: 2 } };
      expect({
        id,
        off: runsOn(id, rerun, on),
        on: runsOn(id, rerun, { ...on, DORITERM_E2B_HOSTED_DISPATCH: "on" }),
      }).toEqual({ id, off: "ubuntu-latest", on: "ubuntu-latest" });
    }
  }
  expect(readFileSync(join(ROOT, ".github", "workflows", "deploy-web.yml"), "utf8")).not.toContain("doriterm-deploy");
});

test("staging and production deploy the build job's tar and nothing else: its sha256 is checked before it is unpacked", () => {
  expect(workflow.jobs["build"] && JSON.stringify(workflow.jobs["build"])).not.toContain("SENTRY_AUTH_TOKEN");
  for (const id of ["staging", "production"]) {
    const steps = workflow.jobs[id]?.steps ?? [];
    const check = steps.findIndex((step) => step.name === "The build job's bytes, and nothing else");
    expect(steps[check]?.env?.["HANDED"]).toBe("${{ needs.build.outputs.sha256 }}");
    expect(steps[check]?.run).toContain("sha256sum --check --strict");
    const firstKey = steps.findIndex((step) => JSON.stringify(step).includes("secrets."));
    expect({ id, before: check >= 0 && check < firstKey }).toEqual({ id, before: true });
    expect(steps.some((step) => /bun (install|run|test)\b/.test(step.run ?? ""))).toBe(false);
  }
});

// #3296: no pull_request event reaches deploy-web.yml, whose dev jobs may run on the self-hosted deploy runner. A labelled
// pull request's staging deploy is deploy-web-pr.yml, where every job runs on a hosted runner.
test("deploy-web.yml has no pull_request trigger, and no job of the pull request workflow can name a self-hosted label", () => {
  expect(Object.keys(workflow.on)).not.toContain("pull_request");
  expect(Object.keys(prWorkflow.on)).toEqual(["pull_request"]);
  for (const [id, job] of Object.entries(prWorkflow.jobs)) {
    expect({ id, runsOn: (job as RunsOnJob)["runs-on"] }).toEqual({ id, runsOn: "ubuntu-latest" });
  }
  expect(readFileSync(join(ROOT, ".github", "workflows", "deploy-web-pr.yml"), "utf8")).not.toMatch(
    /doriterm-deploy|"e2b"/,
  );
  const staging = prWorkflow.jobs["staging"];
  const stagesPr = (labels: string[], draft = false, repo = "sisyphuslabs/doriterm"): Value =>
    evaluate(staging?.if ?? "", {
      contexts: {
        github: {
          repository: "sisyphuslabs/doriterm",
          event: {
            pull_request: { draft, labels: labels.map((name) => ({ name })), head: { repo: { full_name: repo } } },
          },
        },
      },
    });
  expect(stagesPr(["deploy-staging"])).toBe(true);
  expect(stagesPr([])).toBe(false);
  expect(stagesPr(["deploy-staging"], true)).toBe(false);
  expect(stagesPr(["deploy-staging"], false, "someone/fork")).toBe(false);
  expect(prWorkflow.concurrency).toEqual({
    group: "deploy-web-pr-${{ github.event.pull_request.number }}",
    "cancel-in-progress": true,
  });
  // The pull request's own wrangler.jsonc deploys only through deploy-wrangler.ts, against the staging allow-list (#816,
  // #1918).
  expect(staging?.steps.map((step) => step.run ?? "")).toContain("bun .github/scripts/deploy-wrangler.ts deploy");
  expect(staging?.env?.["DEPLOY_WORKER"]).toBe("doriface-web-staging");
  const report = prWorkflow.jobs["staging-report"] as Job & { permissions?: Record<string, string> };
  expect(report.steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.["ref"]).toBe("dev");
  expect((staging as Job & { permissions?: Record<string, string> }).permissions).toEqual({ contents: "read" });
});

/** Runs the build plugin that writes a Sentry DSN's ingest origin into dist/_headers, as `vite build` would. */
function buildHeaders(headers: string | null, dsn: string | undefined): string {
  const root = mkdtempSync(join(tmpdir(), "csp-sentry-origin-"));
  const file = join(root, "_headers");
  if (headers === null) copyFileSync(join(ROOT, "apps", "web", "public", "_headers"), file);
  else writeFileSync(file, headers);
  const plugin = cspSentryOrigin({ VITE_SENTRY_DSN: dsn });
  const hook = (name: string): Function => {
    const found: unknown = Reflect.get(plugin, name);
    if (typeof found !== "function") throw new Error(`no ${name} hook`);
    return found;
  };
  try {
    Reflect.apply(hook("configResolved"), undefined, [{ root, build: { outDir: "." } }]);
    Reflect.apply(hook("closeBundle"), undefined, []);
    return readFileSync(file, "utf8");
  } finally {
    rmSync(root, { recursive: true });
  }
}

const connectSrc = (headers: string): string[] =>
  /^\/\*\n(?:  .*\n)*?  Content-Security-Policy: .*connect-src ([^;]*);/m.exec(headers)?.[1]?.split(" ") ?? [];

test("a build with a Sentry DSN admits that DSN's ingest origin and no other Sentry host", () => {
  const sources = connectSrc(buildHeaders(null, "https://k@o1.ingest.us.sentry.io/3"));
  expect(sources.at(-1)).toBe("https://o1.ingest.us.sentry.io");
  expect(sources.filter((source) => source.includes("*.ingest"))).toEqual([]);
  expect(cspAdmits(sources, "https://o1.ingest.us.sentry.io/api/3/envelope/")).toBe(true);
  expect(cspAdmits(sources, "https://o999.ingest.us.sentry.io/x")).toBe(false);
  for (const url of [
    "wss://relay-doriface.omo.dev/v1/client",
    "wss://relay-doriface.omo.dev:8443/v1/client",
    "wss://relay-doriface.omo.dev:2053/v1/client",
    "https://relay-doriface.omo.dev/v1/pair/abc",
    "wss://stt-rt.soniox.com/transcribe-websocket",
    "wss://stt-rt.eu.soniox.com/transcribe-websocket",
    "https://t.omo.dev/v1/logs",
  ])
    expect({ url, admitted: cspAdmits(sources, url) }).toEqual({ url, admitted: true });
});

test("a build without a Sentry DSN ships _headers exactly as written", () => {
  const source = readFileSync(join(ROOT, "apps", "web", "public", "_headers"), "utf8");
  expect(buildHeaders(null, undefined)).toBe(source);
  expect(buildHeaders(null, "")).toBe(source);
});

test("a build with a Sentry DSN fails when _headers has no page policy to carry its origin", () => {
  expect(() => buildHeaders("/*\n  X-Frame-Options: DENY\n", "https://k@o1.ingest.us.sentry.io/3")).toThrow();
});

// #4019: GitHub marks a waiting job's own deployment "error" when a newer commit replaces it in the lock, so no deploy
// job asks for one; a job records a deployment only after it decided to deploy, and ends it with the job's outcome.
test("a deploy job replaced while it waits records no deployment; one that runs records it and ends it with its outcome", () => {
  type Deploying = Job & { environment?: unknown };
  const decided = {
    staging: "steps.fresh.outputs.deploy == 'true'",
    production: "steps.recheck.outputs.production == 'true'",
  };
  for (const [name, decision] of Object.entries(decided)) {
    const job = workflow.jobs[name] as Deploying | undefined;
    expect(job?.environment).toEqual({ name, deployment: false });
    const steps = job?.steps ?? [];
    const record = steps.findIndex((step) => step.id === "record");
    expect(steps[record]?.if).toBe(decision);
    expect(steps[record]?.run).toBe(`bun .github/scripts/deploy-record.ts start ${name}`);
    expect(record).toBeLessThan(steps.findIndex((step) => step.id === "deploy"));
    const finish = steps.find((step) => step.run === "bun .github/scripts/deploy-record.ts finish");
    expect(finish?.if).toBe("always() && steps.record.outputs.id != ''");
  }
  expect((prWorkflow.jobs["staging"] as Deploying | undefined)?.environment).toEqual({
    name: "staging",
    deployment: false,
  });
  expect(["success", "failure", "cancelled"].map(finalState)).toEqual(["success", "failure", "inactive"]);
});

// #4995: a page of the build before keeps its files, so they join this build's after its bytes were checked and before
// wrangler reads the folder, under the lock that lets one deploy at a time read what is live.
test("staging and production keep the files of the builds before, read from the host they deploy", () => {
  for (const [id, origin] of [
    ["staging", "https://staging.app.doriterm.com"],
    ["production", "https://app.doriterm.com"],
  ] as const) {
    const steps = workflow.jobs[id]?.steps ?? [];
    const at = (run: string): number => steps.findIndex((step) => step.run === run);
    const keep = at(`bun .github/scripts/keep-assets.ts ${origin}`);
    const deploy = at("bun .github/scripts/deploy-wrangler.ts deploy");
    expect(keep).toBeGreaterThan(steps.findIndex((step) => step.name === "The build job's bytes, and nothing else"));
    expect(keep).toBeLessThan(deploy);
    expect(steps[keep]?.if).toBe(steps[deploy]?.if);
  }
});
