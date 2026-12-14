import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Step = { name?: string; run?: string; uses?: string };
type Job = { needs?: string | string[]; if?: string; steps: Step[] };
type Workflow = {
  on: { push: { branches: string[]; paths: string[] }; pull_request: { paths?: string[] } };
  jobs: Record<string, Job>;
};
type Route = { pattern: string; custom_domain?: boolean; zone_id?: string };
type Assets = { directory: string; binding?: string; html_handling?: string; run_worker_first?: string[] | boolean };
type Wrangler = {
  main?: string;
  assets: Assets;
  routes: Route[];
  env: { staging: { assets: Assets; routes: Route[] } };
};

const ROOT = join(import.meta.dir, "..", "..");
const workflow = Bun.YAML.parse(
  readFileSync(join(ROOT, ".github", "workflows", "deploy-landing.yml"), "utf8"),
) as Workflow;
const wrangler = Bun.JSONC.parse(readFileSync(join(ROOT, "apps", "landing", "wrangler.jsonc"), "utf8")) as Wrangler;

const runs = (job: Job): string[] => job.steps.flatMap((step) => (step.run === undefined ? [] : [step.run]));

test("a push deploys and probes staging only; doriterm.com needs a manual run on dev after staging passed", () => {
  const { staging, production } = workflow.jobs;
  if (staging === undefined || production === undefined) throw new Error("deploy-landing.yml lacks a job");
  expect(runs(staging)).toEqual(
    expect.arrayContaining([
      'bunx "$WRANGLER" deploy --env staging',
      "bun .github/scripts/probe-landing.ts https://staging.doriterm.com",
    ]),
  );
  expect(runs(staging)).not.toContain('bunx "$WRANGLER" deploy --env ""');
  // The build ran once, on Blacksmith, with no token; both deploys take its tar by sha256 (#3832).
  expect([workflow.jobs["build"]?.needs, staging.needs, production.needs]).toEqual([
    undefined,
    "build",
    ["build", "staging"],
  ]);
  for (const job of [staging, production]) {
    expect(runs(job).some((run) => run.includes("bun install") || run.includes("bun run"))).toBe(false);
    expect(runs(job)).toContain(
      'echo "$HANDED  $RUNNER_TEMP/handed/landing-dist.tar" | sha256sum --check --strict\ntar -xf "$RUNNER_TEMP/handed/landing-dist.tar" -C apps/landing\n',
    );
  }
  expect(JSON.stringify(workflow.jobs["build"])).not.toContain("secrets.");
  expect(production.if).toContain("github.ref == 'refs/heads/dev'");
  expect(production.if).toContain("github.event_name == 'workflow_dispatch'");
  expect(production.if).toContain("inputs.production");
  expect(production.steps.some((step) => step.uses?.startsWith("actions/download-artifact"))).toBe(true);
});

test("production deploys only after app.doriterm.com, where every Open the app button points, answers", () => {
  const steps = runs(workflow.jobs["production"] ?? { steps: [] });
  const guard = steps.findIndex((run) => run.includes("https://app.doriterm.com"));
  const deploy = steps.indexOf('bunx "$WRANGLER" deploy --env ""');
  expect(guard).toBeGreaterThanOrEqual(0);
  expect(deploy).toBeGreaterThan(guard);
  const probe = steps.indexOf("bun .github/scripts/probe-landing.ts https://terminal.dori.bot");
  expect(probe).toBeGreaterThan(deploy);
  // #3446: the old hosts answer 301 to terminal.dori.bot once production is live.
  expect(steps.at(-1)).toContain("301 https://terminal.dori.bot/");
});

test("terminal.dori.bot, the apex and www go to production and staging.doriterm.com to staging, each pinned to its zone", () => {
  const zone_id = "79ae74d5937b2858a42f6261887e436e";
  expect(wrangler.routes).toEqual([
    { pattern: "terminal.dori.bot", custom_domain: true, zone_id: "091ef8834071a48a530b820d0bd3c17e" },
    { pattern: "doriterm.com", custom_domain: true, zone_id },
    { pattern: "www.doriterm.com", custom_domain: true, zone_id },
  ]);
  expect(wrangler.env.staging.routes).toEqual([{ pattern: "staging.doriterm.com", custom_domain: true, zone_id }]);
});

// #3043: the uptime check reads /healthz, which must be the Worker's answer, not an asset or a 404. #3098: the pages run
// it first too, so their HTML goes gzipped; on staging the rest of the assets (hashed, already compressed) do not.
// #3446: production runs it for every path, so the old doriterm.com hosts redirect wherever they are asked.
test("/healthz and the pages run the Worker before the assets on staging, and every path does on production", () => {
  expect(wrangler.main).toBe("src/worker.ts");
  expect([wrangler.assets.binding, wrangler.env.staging.assets.binding]).toEqual(["ASSETS", "ASSETS"]);
  expect(wrangler.assets.run_worker_first).toBe(true);
  expect(wrangler.env.staging.assets.run_worker_first).toEqual([
    "/healthz",
    "/",
    "/docs/*",
    "/privacy/*",
    "/telemetry/*",
  ]);
});

test("the page frames the mockup at its folder index, which the host serves without a redirect", () => {
  for (const assets of [wrangler.assets, wrangler.env.staging.assets])
    expect(assets.html_handling).toBe("auto-trailing-slash");
  const page = readFileSync(join(ROOT, "apps", "landing", "index.html"), "utf8");
  const sources = [...page.matchAll(/data-src="([^"]+)"/g)].map((match) => match[1]);
  expect(sources).toEqual([
    "/mockup/?view=desktop",
    "/mockup/?view=phone",
    "/mockup/?view=workspace",
    "/mockup/?view=browser",
    "/mockup/?view=files",
    "/mockup/?view=phone-agents",
    "/mockup/?view=agents",
    "/mockup/?view=devices",
  ]);
  expect(readFileSync(join(ROOT, "apps", "landing", "mockup", "index.html"), "utf8")).toContain("/src/mockup/main.tsx");
  const probe = readFileSync(join(ROOT, ".github", "scripts", "probe-landing.ts"), "utf8");
  expect(probe).toContain('path: "/mockup/"');
});

test("a labelled PR deploys staging only when it touches the landing, and a manual run only from dev", () => {
  expect(workflow.on.pull_request.paths).toEqual(workflow.on.push.paths);
  expect(workflow.on.pull_request.paths).toContain("apps/landing/**");
  const staging = workflow.jobs["staging"]?.if ?? "";
  expect(staging).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/dev'");
  expect(staging).toContain("github.event.pull_request.head.repo.full_name == github.repository");
});

// #3338's mockups draw code with Pierre's highlighter, which compiles WebAssembly: the page's CSP allows that and no
// other eval, as the app's own does (deploy-web.test.ts).
test("the landing's CSP lets the mockups compile WebAssembly and nothing else evaluate code", () => {
  const headers = readFileSync(join(ROOT, "apps", "landing", "public", "_headers"), "utf8");
  const csp = headers.match(/Content-Security-Policy: (.+)/)?.[1] ?? "";
  const scripts = csp
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("script-src"));
  expect(scripts).toBe("script-src 'self' 'wasm-unsafe-eval'");
});
