import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { problemsAt, stagingAddress } from "../../.github/scripts/probe-mcp.ts";

type Step = { name?: string; run?: string; if?: string };
type Job = { needs?: string; if?: string; environment?: string; env?: Record<string, string>; steps: Step[] };
type Workflow = { on: Record<string, { branches?: string[]; paths?: string[] } | null>; jobs: Record<string, Job> };

const FILE = join(import.meta.dir, "..", "..", ".github", "workflows", "deploy-mcp.yml");
const text = readFileSync(FILE, "utf8");
const workflow = Bun.YAML.parse(text) as Workflow;
const runs = (job: Job | undefined): string[] => (job?.steps ?? []).flatMap((step) => (step.run ? [step.run] : []));

test("only dev reaches staging, and nothing here reaches production (#2780)", () => {
  expect(Object.keys(workflow.on).toSorted()).toEqual(["push", "workflow_dispatch"]);
  expect(workflow.on["push"]?.branches).toEqual(["dev"]);
  expect(workflow.on["push"]?.paths).toContain("apps/mcp/**");
  expect(Object.keys(workflow.jobs)).toEqual(["test", "staging"]);
  for (const job of Object.values(workflow.jobs)) expect(job.if).toBe("github.ref == 'refs/heads/dev'");
  expect(workflow.jobs["staging"]?.environment).toBe("staging");
  expect(workflow.jobs["staging"]?.env).toEqual({
    DEPLOY_CONFIG: "apps/mcp/wrangler.jsonc",
    DEPLOY_ENV: "staging",
    DEPLOY_WORKER: "doriterm-mcp-staging",
    DEPLOY_HOSTS: "workers.dev",
    PRODUCTION_WORKER: "doriterm-mcp",
  });
});

test("the job with the token installs and tests nothing; the version before is recorded, and comes back when the probe fails", () => {
  const { test: tests, staging } = workflow.jobs;
  expect(runs(tests)).toContain("bun test apps/mcp");
  expect(JSON.stringify(tests)).not.toContain("secrets.");
  expect(staging?.needs).toBe("test");
  expect(runs(staging)).toEqual([
    'echo "version=$(bun .github/scripts/get-deploy.ts live doriterm-mcp-staging)" >> "$GITHUB_OUTPUT"',
    "bun .github/scripts/deploy-wrangler.ts deploy",
    "bun .github/scripts/probe-mcp.ts doriterm-mcp-staging",
    'bun .github/scripts/deploy-wrangler.ts rollback "$VERSION" --message "deploy-mcp probe failed" --yes',
  ]);
  expect(staging?.steps.at(-1)?.if).toBe(
    "failure() && steps.deploy.outcome == 'success' && steps.live.outputs.version != 'none'",
  );
});

const at = "https://doriterm-mcp-staging.example.workers.dev";
/** A Worker as apps/mcp answers without a grant, with `change` to one of its answers. */
const worker =
  (change: { readonly status?: number; readonly resource?: string } = {}) =>
  async (url: string, init?: RequestInit): Promise<Response> =>
    init?.method === "POST"
      ? new Response(null, {
          status: change.status ?? 401,
          headers: { "www-authenticate": `Bearer resource_metadata="${at}/.well-known/oauth-protected-resource"` },
        })
      : Response.json({ resource: change.resource ?? new URL(url).origin });

test("the probe wants a call without a grant refused, and staging known by its own address", async () => {
  expect(stagingAddress("doriterm-mcp-staging", { subdomain: "example" })).toBe(at);
  expect(() => stagingAddress("doriterm-mcp-staging", {})).toThrow("no workers.dev address");
  expect(await problemsAt(at, worker())).toEqual([]);
  expect(await problemsAt(at, worker({ status: 200 }))).toEqual(["a call without a grant: 200"]);
  expect(await problemsAt(at, worker({ resource: "https://mcp.doriterm.com" }))).toEqual(["its own address: 200"]);
  expect(await problemsAt(at, () => Promise.reject(new Error("down")))).toEqual([
    "a call without a grant: down",
    "its own address: down",
  ]);
});
