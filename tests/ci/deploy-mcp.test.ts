import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { originOf, problemsAt } from "../../.github/scripts/probe-mcp.ts";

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
  expect(workflow.jobs["staging"]?.environment).toBe("mcp-staging");
  expect(workflow.jobs["staging"]?.env).toEqual({
    DEPLOY_CONFIG: "apps/mcp/wrangler.jsonc",
    DEPLOY_ENV: "staging",
    DEPLOY_WORKER: "doriterm-mcp-staging",
    DEPLOY_HOSTS: "workers.dev",
    PRODUCTION_WORKER: "doriterm-mcp",
  });
});

const SECRETS = ["MCP_STAGING_ACCOUNT", "MCP_STAGING_ORIGIN", "MCP_STAGING_TOKEN"];

test("the job stops when a secret of its own is missing, and names no other, so nothing falls back to a wider token", async () => {
  const named = [...text.matchAll(/secrets\.(\w+)/g)].map(([, name]) => name);
  expect([...new Set(named)].toSorted()).toEqual(SECRETS);
  const [first] = runs(workflow.jobs["staging"]);
  const check = async (env: Record<string, string>) => {
    const child = Bun.spawn(["bash", "-e", "-c", first ?? "exit 9"], { env: { PATH: process.env["PATH"], ...env } });
    return { code: await child.exited, said: await new Response(child.stdout).text() };
  };
  const all = Object.fromEntries(SECRETS.map((name) => [name, `value of ${name}`]));
  expect(await check(all)).toEqual({ code: 0, said: "" });
  const without = await Promise.all(SECRETS.map((name) => check({ ...all, [name]: "" })));
  expect(without).toEqual(
    SECRETS.map((name) => ({ code: 1, said: expect.stringMatching(new RegExp(`^::error.*${name} is not set`)) })),
  );
  expect(without.some(({ said }) => said.includes("value of"))).toBe(false);
});

test("the job with the token installs nothing and reaches its one Worker only; a failed probe brings the version before back", () => {
  const { test: tests, staging } = workflow.jobs;
  expect(runs(tests)).toContain("bun test apps/mcp");
  expect(JSON.stringify(tests)).not.toContain("secrets.");
  expect(staging?.needs).toBe("test");
  // `wrangler deploy` would also read the account's address, which a token for one Worker need not allow.
  expect(runs(staging).slice(1)).toEqual([
    expect.stringMatching(/get-deploy\.ts live doriterm-mcp-staging\)\n\[ "\$version" != none \] \|\| .*exit 1; \}\n/),
    "bun .github/scripts/deploy-wrangler.ts versions upload",
    expect.stringContaining("version-upload"),
    'bun .github/scripts/deploy-wrangler.ts versions deploy "$VERSION@100" --yes',
    expect.stringMatching(/^live=\$\(bun \.github\/scripts\/get-deploy\.ts live doriterm-mcp-staging\)\n/),
    "bun .github/scripts/probe-mcp.ts",
    'bun .github/scripts/deploy-wrangler.ts rollback "$VERSION" --message "deploy-mcp probe failed" --yes',
  ]);
  // Cloudflare may have switched although the step that asked for it failed, timed out or was cancelled.
  expect(staging?.steps.at(-1)?.if).toBe("(failure() || cancelled()) && steps.upload.outcome == 'success'");
});

test("a deploy counts only when the version just uploaded is the one that answers", async () => {
  const step = workflow.jobs["staging"]?.steps.find(({ name }) => name === "It is the live version");
  const [ours, other] = ["1", "2"].map((digit) => `${digit.repeat(8)}-1111-4111-8111-${digit.repeat(12)}`);
  const ends = async (live: string): Promise<number> => {
    // Stands in for the bun that asks Cloudflare.
    const script = `bun() { echo "${live}"; }; ${step?.run ?? "exit 9"}`;
    return Bun.spawn(["bash", "-e", "-c", script], { env: { VERSION: ours }, stdout: "ignore" }).exited;
  };
  expect(await Promise.all([ours, other, "none", ""].map((live) => ends(live ?? "")))).toEqual([0, 1, 1, 1]);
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
  expect(originOf(at)).toBe(at);
  for (const other of [undefined, "", "https://mcp.doriterm.com", `${at}/`, at.replace("https", "http")])
    expect(() => originOf(other)).toThrow("MCP_STAGING_ORIGIN");
  expect(await problemsAt(at, worker())).toEqual([]);
  expect(await problemsAt(at, worker({ status: 200 }))).toEqual(["a call without a grant: 200"]);
  expect(await problemsAt(at, worker({ resource: "https://mcp.doriterm.com" }))).toEqual(["its own address: 200"]);
  expect(await problemsAt(at, () => Promise.reject(new Error("down")))).toEqual([
    "a call without a grant: down",
    "its own address: down",
  ]);
});
