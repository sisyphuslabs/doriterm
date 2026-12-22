import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bindingProblems, exposure, liveVersion } from "../../.github/scripts/get-deploy.ts";

type Step = { name?: string; run?: string; if?: string; id?: string };
type Job = {
  needs?: string | string[];
  if?: string;
  environment?: string;
  env?: Record<string, string>;
  steps: Step[];
};
type Workflow = { on: { push: { paths: string[] }; pull_request: { paths: string[] } }; jobs: Record<string, Job> };

const ROOT = join(import.meta.dir, "..", "..");
const workflow = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "deploy-get.yml"), "utf8")) as Workflow;
const wranglerText = readFileSync(join(ROOT, "apps", "get", "wrangler.jsonc"), "utf8");
const wrangler: unknown = Bun.JSONC.parse(wranglerText);

const runs = (job: Job | undefined): string[] => (job?.steps ?? []).flatMap((step) => (step.run ? [step.run] : []));
const at = (steps: string[], needle: string): number => steps.findIndex((run) => run.includes(needle));

test("each environment checks its target, its bindings and its bucket's privacy before it migrates and deploys", () => {
  for (const [name, env, worker, bucket, origin] of [
    ["staging", "staging", "doriterm-get-staging", "doriterm-releases-staging", "https://staging.get.doriterm.com"],
    ["production", '""', "doriterm-get", "doriterm-releases", "https://get.doriterm.com"],
  ] as const) {
    const steps = runs(workflow.jobs[name]);
    // Every wrangler command goes through deploy-wrangler.ts, which checks the target against the job's env (#1918).
    expect(workflow.jobs[name]?.env).toMatchObject({
      DEPLOY_CONFIG: "apps/get/wrangler.jsonc",
      DEPLOY_ENV: env === '""' ? "" : env,
      DEPLOY_WORKER: worker,
    });
    const order = [
      at(steps, 'echo "$BUNDLED  apps/get/dist/worker.js" | sha256sum --check --strict'),
      at(steps, `get-deploy.ts bindings apps/get/wrangler.jsonc ${env}`),
      at(steps, `get-deploy.ts private ${bucket}`),
      at(steps, `get-deploy.ts live ${worker}`),
      at(steps, "deploy-wrangler.ts d1 migrations apply"),
      at(steps, 'deploy-wrangler.ts deploy --var "ACCOUNT_ID:$CLOUDFLARE_ACCOUNT_ID"'),
      at(steps, `probe-get.ts ${origin}`),
      at(steps, 'deploy-wrangler.ts rollback "$VERSION"'),
    ];
    expect([name, order.every((index, i) => index >= 0 && (i === 0 || index > (order[i - 1] ?? 0)))]).toEqual([
      name,
      true,
    ]);
    const rollback = workflow.jobs[name]?.steps.at(-1);
    expect(rollback?.if).toBe("failure() && steps.deploy.outcome == 'success' && steps.live.outputs.version != 'none'");
  }
});

test("production runs only from a manual run on dev after staging, and a pull request reaches staging only by label", () => {
  const { staging, production } = workflow.jobs;
  // The unit tests run once, in a job with no secret (#3832); both deploys wait for it and install nothing.
  expect([workflow.jobs["test"]?.needs, staging?.needs, production?.needs]).toEqual([
    undefined,
    "test",
    ["test", "staging"],
  ]);
  expect(runs(workflow.jobs["test"])).toContain("bun test apps/get");
  expect(runs(workflow.jobs["test"]).join("\n")).toContain("bun run --cwd apps/get build");
  expect(Reflect.get(Object(wrangler), "main")).toBe("dist/worker.js");
  expect(JSON.stringify(workflow.jobs["test"])).not.toContain("secrets.");
  for (const job of [staging, production]) expect(runs(job).some((run) => /bun (install|test)/.test(run))).toBe(false);
  expect(workflow.jobs["test"]?.if).toBe(staging?.if);
  expect(production?.environment).toBe("production");
  expect(production?.if).toBe(
    "github.ref == 'refs/heads/dev' && github.event_name == 'workflow_dispatch' && inputs.production",
  );
  expect(staging?.if).toContain("contains(github.event.pull_request.labels.*.name, 'deploy-staging')");
  expect(staging?.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  expect(runs(staging).some((run) => run.includes('--env ""'))).toBe(false);
  expect(workflow.on.pull_request.paths).toEqual(workflow.on.push.paths);
  expect(workflow.on.push.paths).toContain("apps/get/**");
});

test("wrangler.jsonc binds each environment to its own data, keeps no request log and holds no account, zone or id", () => {
  expect(bindingProblems(wrangler, "")).toEqual([]);
  expect(bindingProblems(wrangler, "staging")).toEqual([]);
  expect(wranglerText).not.toMatch(/account_id|zone_id|database_id|[0-9a-f]{32}/);
  const swapped = JSON.parse(JSON.stringify(wrangler));
  swapped.env.staging.r2_buckets = [{ binding: "RELEASES", bucket_name: "doriterm-releases" }];
  swapped.env.staging.observability = { enabled: true };
  swapped.env.staging.vars.ANALYTICS_TOKEN = "x";
  expect(bindingProblems(swapped, "staging")).toEqual([
    'the R2 bucket is ["doriterm-releases"], not [doriterm-releases-staging]',
    "observability is not off",
    "ANALYTICS_TOKEN is written in the file",
  ]);
});

test("a section that would ship request events off the Worker, by Logpush or a tail consumer, is refused (#1981)", () => {
  const shipping = JSON.parse(JSON.stringify(wrangler));
  shipping.env.staging.logpush = true;
  shipping.env.staging.tail_consumers = [{ service: "doriterm-tail" }];
  expect(bindingProblems(shipping, "staging")).toEqual(["logpush is on", "it has tail consumers (1)"]);
  // Production is the top-level section; a named environment that sets neither key is held to the top-level values.
  const inherited = JSON.parse(JSON.stringify(wrangler));
  inherited.logpush = true;
  inherited.tail_consumers = [{ service: "doriterm-tail" }];
  expect(bindingProblems(inherited, "")).toEqual(["logpush is on", "it has tail consumers (1)"]);
  expect(bindingProblems(inherited, "staging")).toEqual(["logpush is on", "it has tail consumers (1)"]);
  inherited.env.staging.logpush = false;
  inherited.env.staging.tail_consumers = [];
  expect(bindingProblems(inherited, "staging")).toEqual([]);
});

test("a bucket with an r2.dev URL or a custom domain is public, and the live version is the one most traffic gets", () => {
  expect(exposure({ enabled: false }, { domains: [] })).toEqual([]);
  expect(exposure({ enabled: true }, { domains: [{ domain: "files.example" }] })).toEqual([
    "its r2.dev URL is not disabled",
    "it has custom domains (1)",
  ]);
  expect(exposure(undefined, undefined)).toEqual(["its r2.dev URL is not disabled"]);
  const a = "11111111-2222-3333-4444-555555555555";
  const b = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  expect(
    liveVersion({
      deployments: [
        {
          versions: [
            { version_id: a, percentage: 10 },
            { version_id: b, percentage: 90 },
          ],
        },
      ],
    }),
  ).toBe(b);
  expect(liveVersion({ deployments: [] })).toBe("none");
  expect(liveVersion({ deployments: [{ versions: [{ version_id: "$(rm -rf /)", percentage: 100 }] }] })).toBe("none");
});
