import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { evaluate, type Value } from "./gh-expression.ts";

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
type Job = { needs?: string | string[]; if?: string; concurrency?: Concurrency; steps: Step[] };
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
const wrangler = Bun.JSONC.parse(readFileSync(join(ROOT, "apps", "web", "wrangler.jsonc"), "utf8")) as Wrangler;

const runs = (job: Job): string[] => job.steps.flatMap((step) => (step.run === undefined ? [] : [step.run]));

/** The github and inputs contexts of one event that starts this workflow. */
type Event = { github: Record<string, Value>; inputs?: Record<string, Value> };
/** CI's run on one event, completed with one conclusion, as workflow_run delivers it. */
const ciRun = (conclusion: string, event = "push", repo = "sisyphuslabs/doriterm"): Event => ({
  github: {
    event_name: "workflow_run",
    ref: "refs/heads/dev",
    run_id: 101,
    repository: "sisyphuslabs/doriterm",
    event: {
      workflow_run: {
        conclusion,
        event,
        head_branch: "dev",
        head_sha: "0123456789abcdef0123456789abcdef01234567",
        head_repository: { full_name: repo },
      },
    },
  },
});
const push = ciRun("success");
const pullRequest: Event = {
  github: { event_name: "pull_request", ref: "refs/pull/7/merge", run_id: 102, event: { pull_request: { number: 7 } } },
};
const dispatch = (ref: string, production: boolean): Event => ({
  github: { event_name: "workflow_dispatch", ref, run_id: 103 },
  inputs: { production },
});
const group = (event: Event): Value => evaluate(workflow.concurrency.group, { contexts: event });
const cancels = (event: Event): Value =>
  evaluate(String(workflow.concurrency["cancel-in-progress"]), { contexts: event });

// A group keeps one pending run, so whatever shares dev's group can replace a pending dev push run (#868, #884).
test("only what deploys dev to production shares dev's concurrency group, and dev deploys are never cancelled", () => {
  expect([group(push), cancels(push)]).toEqual(["deploy-web-dev", false]);
  for (const red of [ciRun("failure"), ciRun("cancelled"), ciRun("success", "pull_request")]) {
    expect(group(red)).toBe("deploy-web-run-101");
  }
  expect([group(dispatch("refs/heads/dev", true)), cancels(dispatch("refs/heads/dev", true))]).toEqual([
    "deploy-web-dev",
    false,
  ]);
  expect([group(pullRequest), cancels(pullRequest)]).toEqual(["deploy-web-pr-7", true]);
  for (const manual of [dispatch("refs/heads/dev", false), dispatch("refs/heads/feature", true)]) {
    expect(group(manual)).not.toBe("deploy-web-dev");
    expect(group(manual)).toContain(String(manual.github["run_id"]));
  }
});

// #929, #1143: probe-web.ts wants this build's index.html byte for byte, so a second staging deploy before the probe
// ends fails it, or passes it on the other run's build. queue: max keeps every waiting deploy, where a group's single
// pending slot would let a newer run cancel a pending dev deploy (#868, #884).
// Before a run reaches the staging queue the run-level group (tested above) still applies: a newer push to one pull
// request cancels that pull request's own older run, while dev runs wait there in order (#1783, dev-push-queue.test.ts).
test("every run deploys and probes staging in one queue, where no run cancels a deploy that is waiting in it", () => {
  const { staging } = workflow.jobs;
  if (staging?.concurrency === undefined) throw new Error("deploy-web.yml's staging job has no concurrency group");
  const { concurrency } = staging;
  const events = [push, pullRequest, dispatch("refs/heads/dev", true), dispatch("refs/heads/dev", false)];
  const groups = events.map((event) => evaluate(concurrency.group, { contexts: event }));
  expect(new Set(groups).size).toBe(1);
  expect(groups).not.toContain(group(push));
  expect(concurrency.queue).toBe("max");
  for (const event of events) {
    expect(evaluate(String(concurrency["cancel-in-progress"] ?? false), { contexts: event })).toBe(false);
  }
});

// #3103: a push to dev deployed production while that commit's CI was still running, and then red.
test("a push deploys nothing: production follows CI's run on dev, and only a run that completed with success", () => {
  expect(Object.keys(workflow.on).toSorted()).toEqual(["pull_request", "workflow_dispatch", "workflow_run"]);
  expect(workflow.on["workflow_run"]).toEqual({ workflows: ["CI"], types: ["completed"], branches: ["dev"] });
  const { gate } = workflow.jobs;
  if (gate?.if === undefined) throw new Error("deploy-web.yml lacks a gate job with an if:");
  const admitted = (event: Event): Value => evaluate(gate.if ?? "", { contexts: event });
  expect(admitted(ciRun("success"))).toBe(true);
  for (const event of [
    ciRun("failure"),
    ciRun("cancelled"),
    ciRun("timed_out"),
    ciRun("success", "pull_request"),
    ciRun("success", "merge_group"),
    ciRun("success", "push", "someone/fork"),
  ]) {
    expect({ event: event.github["event"], admitted: admitted(event) }).toEqual({
      event: event.github["event"],
      admitted: false,
    });
  }
  const decide = gate.steps.find((step) => step.run === "bun .github/scripts/deploy-web-gate.ts");
  expect(decide?.env?.["HEAD_SHA"]).toBe("${{ github.event.workflow_run.head_sha || github.sha }}");
});

test("every job checks out the commit CI passed, never dev's moving tip, and the build names that commit", () => {
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
    expect({ name, ref: checkout?.with?.["ref"] }).toEqual({ name, ref: "${{ github.event.workflow_run.head_sha }}" });
  }
  const build = workflow.jobs["staging"]?.steps.find((step) => step.name === "Build apps/web");
  expect(build?.env?.["DORIFACE_BUILD_COMMIT"]).toBe("${{ needs.gate.outputs.sha }}");
  expect(workflow.jobs["staging"]?.needs).toBe("gate");
  expect(workflow.jobs["staging"]?.if).toBe("needs.gate.outputs.staging == 'true'");
});

test("production deploys only from dev, after staging was deployed and probed, from staging's own build", () => {
  const { staging, production } = workflow.jobs;
  if (staging === undefined || production === undefined) throw new Error("deploy-web.yml lacks a job");
  expect(production.needs).toEqual(["gate", "staging"]);
  const deploys = (event: Event, gate: string): Value =>
    evaluate(production.if ?? "", {
      contexts: { ...event, needs: { gate: { outputs: { production: gate } } } },
    });
  expect(deploys(push, "true")).toBe(true);
  expect(deploys(push, "false")).toBe(false);
  expect(deploys(pullRequest, "true")).toBe(false);
  expect(deploys(dispatch("refs/heads/feature", true), "true")).toBe(false);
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
  expect(runs(staging).slice(-3)).toEqual([
    'bunx "$WRANGLER" deploy --env staging',
    "bun .github/scripts/probe-web.ts https://staging.app.doriterm.com",
    "bun .github/scripts/probe-web.ts https://doriface-staging.omo.dev",
  ]);
  expect(runs(staging)).not.toContain('bunx "$WRANGLER" deploy --env ""');
  expect(runs(production)).toEqual([
    'bun .github/scripts/deploy-target.ts apps/web/wrangler.jsonc "" doriface-web app.doriterm.com doriface.omo.dev',
    'bunx "$WRANGLER" deploy --env ""',
    "bun .github/scripts/probe-web.ts https://app.doriterm.com",
    "bun .github/scripts/probe-web.ts https://doriface.omo.dev",
  ]);
  expect(production.steps.some((step) => step.uses?.startsWith("actions/download-artifact"))).toBe(true);
});

// #929: a deploy that failed leaves nothing new to probe; each probe retries for minutes, so probing then only burns time.
test("each host is probed only after that job's deploy succeeded, and a failed probe does not skip the next host", () => {
  for (const job of [workflow.jobs["staging"], workflow.jobs["production"]]) {
    if (job === undefined) throw new Error("deploy-web.yml lacks a deploy job");
    const deploy = job.steps.findIndex((step) => step.run?.startsWith('bunx "$WRANGLER" deploy'));
    const deployId = job.steps[deploy]?.id;
    const probes = job.steps.slice(deploy + 1).filter((step) => step.run?.includes("probe-web.ts"));
    expect(probes.length).toBe(2);
    const probed = (outcome: string, status: "success" | "failure"): boolean[] =>
      probes.map((probe) =>
        Boolean(
          evaluate(probe.if ?? "success()", {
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
      not_found_handling: "single-page-application",
      run_worker_first: ["/healthz", "/storage-mark"],
    });
  }
});

test("every page runs only this origin's scripts and connects only to this origin, the relay and Soniox's real-time hosts", async () => {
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
