import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deployWrangler, type Spawn } from "../../.github/scripts/deploy-wrangler.ts";

const ROOT = join(import.meta.dir, "..", "..");
const WEB = join(ROOT, "apps", "web", "wrangler.jsonc");
const WRANGLER = "wrangler@4.158.0";
const STAGING = ["doriface-web-staging", "staging.app.doriterm.com", "doriface-staging.omo.dev"];
const PRODUCTION = ["doriface-web", "app.doriterm.com", "doriface.omo.dev"];
/** Every workflow that runs wrangler, and so must run it through deploy-wrangler.ts only (#1918). */
const WORKFLOWS = ["deploy-web.yml", "deploy-web-pr.yml", "deploy-landing.yml", "deploy-get.yml", "deploy-mcp.yml"];
/** Those without a production job. */
const STAGING_ONLY: ReadonlySet<string> = new Set(["deploy-web-pr.yml", "deploy-mcp.yml"]);

const scratch = mkdtempSync(join(tmpdir(), "deploy-wrangler-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** The production worker a staging job names in its env, so a renamed top level cannot move the baseline. */
const PRODUCTION_WORKER = { PRODUCTION_WORKER: "doriface-web" };

type Run = { code: number; out: string; spawned: { argv: string[]; cwd: string }[] };

/** Runs the wrapper as a job with this allow-list would, with a spawner that records wrangler instead of starting it. */
const run = async (args: readonly string[], vars: Record<string, string | undefined>): Promise<Run> => {
  const spawned: Run["spawned"] = [];
  const out: string[] = [];
  const spawn: Spawn = async (argv, options) => {
    spawned.push({ argv, cwd: options.cwd });
    return { code: 0, stdout: "" };
  };
  const { code } = await deployWrangler(args, { WRANGLER, ...vars }, ROOT, {
    spawn,
    log: (line) => out.push(line),
  });
  return { code, out: out.join("\n"), spawned };
};

/** `wrangler deploy` with `file` as the job's config, `env` its environment ("" is production) and its worker and hosts. */
const check = (
  file: string,
  env: string,
  [worker, ...hosts]: readonly string[],
  vars: Record<string, string> = env === "" ? {} : PRODUCTION_WORKER,
  args: readonly string[] = ["deploy"],
): Promise<Run> =>
  run(args, {
    DEPLOY_CONFIG: file,
    DEPLOY_ENV: env,
    DEPLOY_WORKER: worker,
    DEPLOY_HOSTS: hosts.join(" "),
    ...vars,
  });

const expectRefused = (result: Run): void => {
  expect(result.code).toBe(1);
  expect(result.out).toContain("::error");
  expect(result.spawned).toEqual([]);
};

/**
 * apps/web/wrangler.jsonc with its staging section, and the production top level, changed as a pull request could
 * change them.
 */
const edited = (
  name: string,
  edit: (staging: Record<string, unknown>, production: Record<string, unknown>) => void,
): string => {
  const config = Bun.JSONC.parse(readFileSync(WEB, "utf8")) as { env: { staging: Record<string, unknown> } };
  edit(config.env.staging, config);
  const file = join(scratch, `${name}.jsonc`);
  writeFileSync(file, JSON.stringify(config));
  return file;
};

type Step = { run?: string; env?: Record<string, string>; "working-directory"?: string };
type Job = {
  environment?: string | { name: string; deployment?: boolean };
  env?: Record<string, string>;
  steps: Step[];
};

const jobsOf = (workflow: string): Record<string, Job> =>
  (Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", workflow), "utf8")) as { jobs: Record<string, Job> })
    .jobs;

test("the web app's own configuration deploys staging and production to exactly their hosts", async () => {
  const staging = await check(WEB, "staging", STAGING);
  expect(staging.code).toBe(0);
  expect(staging.spawned).toEqual([
    { argv: ["bunx", WRANGLER, "deploy", "--config", WEB, "--env", "staging"], cwd: dirname(WEB) },
  ]);
  const production = await check(WEB, "", PRODUCTION);
  expect(production.code).toBe(0);
  expect(production.spawned.map(({ argv }) => argv)).toEqual([
    ["bunx", WRANGLER, "deploy", "--config", WEB, "--env", ""],
  ]);
});

// #1918: the check is part of the deploy itself, so a staging config naming a production host never reaches wrangler or
// the network, whatever ran before it.
test("a staging config naming a production host is refused before wrangler or any request starts", async () => {
  const file = edited("production-host", (staging) => {
    staging["routes"] = [{ pattern: "app.doriterm.com", custom_domain: true }];
  });
  const realFetch = globalThis.fetch;
  const requests: unknown[] = [];
  globalThis.fetch = Object.assign(
    async (input: unknown) => {
      requests.push(input);
      throw new Error("deploy-wrangler.ts made a request");
    },
    { preconnect: realFetch.preconnect },
  );
  try {
    const commands = [["deploy"], ["rollback", "v1", "-y", "-m", "smoke"], ["deployments", "status", "--json"]];
    for (const refused of await Promise.all(
      commands.map((args) => check(file, "staging", STAGING, PRODUCTION_WORKER, args)),
    )) {
      expectRefused(refused);
      expect(refused.out).toContain('route "app.doriterm.com" is not one of staging.app.doriterm.com');
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  expect(requests).toEqual([]);
});

// What wrangler deploys is the file plus its command line: a flag that names another config, environment, worker, route
// or domain would deploy something the check never read.
test("a command line that would move the target, or a command the jobs do not run, never reaches wrangler", async () => {
  const commands = [
    ["deploy", "--route", "app.doriterm.com/*"],
    ["deploy", "--routes", "app.doriterm.com/*"],
    ["deploy", "--domain", "app.doriterm.com"],
    ["deploy", "--domains", "app.doriterm.com"],
    ["deploy", "--config", join(scratch, "other.jsonc")],
    ["deploy", "-c", join(scratch, "other.jsonc")],
    ["deploy", "--env", ""],
    ["deploy", "-e", ""],
    ["deploy", "--name", "doriface-web"],
    ["deploy", "--var=ACCOUNT_ID:x"],
    ["deploy", "src/worker.ts"],
    ["deploy", "--var"],
    ["rollback", "-y"],
    ["versions", "deploy"],
    ["versions", "deploy", "v1@100", "--name", "doriface-web"],
    ["versions", "upload", "--preview-alias", "x"],
    ["triggers", "deploy"],
    ["d1", "migrations", "apply", "doriface", "--remote"],
    [],
  ];
  const results = await Promise.all(commands.map((args) => check(WEB, "staging", STAGING, PRODUCTION_WORKER, args)));
  for (const [index, refused] of results.entries()) {
    expect([commands[index], refused.code, refused.spawned]).toEqual([commands[index], 1, []]);
    expect(refused.out).toContain("::error");
  }
});

test("each command the deploy jobs run reaches wrangler with the checked config and environment appended", async () => {
  const get = join(ROOT, "apps", "get", "wrangler.jsonc");
  const target = ["doriterm-get-staging", "staging.get.doriterm.com"];
  const vars = { PRODUCTION_WORKER: "doriterm-get" };
  const commands = [
    ["deploy", "--var", "ACCOUNT_ID:account"],
    ["versions", "upload"],
    ["versions", "deploy", "v1@100", "--yes"],
    ["rollback", "v1", "--message", "probe failed", "--yes"],
    ["rollback", "v1", "-y", "-m", "probe failed"],
    ["deployments", "status", "--json"],
    ["d1", "migrations", "apply", "doriterm-get-staging", "--remote"],
  ];
  const results = await Promise.all(commands.map((args) => check(get, "staging", target, vars, args)));
  for (const [index, passed] of results.entries()) {
    const args = commands[index] ?? [];
    expect([args, passed.code]).toEqual([args, 0]);
    expect(passed.spawned).toEqual([
      { argv: ["bunx", WRANGLER, ...args, "--config", get, "--env", "staging"], cwd: dirname(get) },
    ]);
  }
  // Migrations go only to a database this environment binds.
  expectRefused(await check(get, "staging", target, vars, ["d1", "migrations", "apply", "doriterm-get", "--remote"]));
});

test("a job without its whole allow-list, or with a wrangler that is not a pinned release, runs nothing", async () => {
  const full = {
    DEPLOY_CONFIG: WEB,
    DEPLOY_ENV: "staging",
    DEPLOY_WORKER: "doriface-web-staging",
    DEPLOY_HOSTS: "staging.app.doriterm.com doriface-staging.omo.dev",
    ...PRODUCTION_WORKER,
  };
  expect((await run(["deploy"], full)).code).toBe(0);
  const missing = [...Object.keys(full), "WRANGLER"];
  const incomplete = await Promise.all(missing.map((name) => run(["deploy"], { ...full, [name]: undefined })));
  expect(incomplete.map(({ code, spawned }) => [code, spawned])).toEqual(missing.map(() => [2, []]));
  expect((await run(["deploy"], { ...full, DEPLOY_HOSTS: " " })).spawned).toEqual([]);
  const unpinned = ["wrangler", "wrangler@latest", "evil@4.158.0", "wrangler@4.158.0 --config x"];
  const refused = await Promise.all(unpinned.map((wrangler) => run(["deploy"], { ...full, WRANGLER: wrangler })));
  expect(refused.map(({ code, spawned }) => [code, spawned])).toEqual(unpinned.map(() => [2, []]));
});

// Every problem deploy-target.ts finds (tests/ci/deploy-target.test.ts) stops the command, a binding as well as a host.
test("a staging section that binds the production worker never reaches wrangler", async () => {
  const file = edited("service", (staging) => {
    staging["services"] = [{ binding: "WEB", service: "doriface-web" }];
  });
  expectRefused(await check(file, "staging", STAGING));
});

// #1918: the check must be the deploy step itself, so no step may reach wrangler any other way.
test("every deploy job runs wrangler only through deploy-wrangler.ts, with an allow-list its own config passes", async () => {
  const environments = { staging: "staging", production: "" } as const;
  const deployJobs = WORKFLOWS.flatMap((name) =>
    Object.entries(environments)
      .filter(([job]) => !(STAGING_ONLY.has(name) && job === "production"))
      .map(([job, stage]) => {
        const { environment, env: vars = {}, steps } = jobsOf(name)[job] ?? { steps: [] };
        return { name, job, stage, environment, vars, steps };
      }),
  );
  const deploys = await Promise.all(
    deployJobs.map(({ vars }) => run(["deploy"], { ...vars, DEPLOY_CONFIG: join(ROOT, vars["DEPLOY_CONFIG"] ?? "") })),
  );
  for (const [index, { name, job, stage, environment, vars, steps }] of deployJobs.entries()) {
    const runs = steps.map((step) => step.run ?? "");
    const own = name === "deploy-mcp.yml" ? "mcp-staging" : job;
    expect([name, job, typeof environment === "string" ? environment : environment?.name]).toEqual([name, job, own]);
    expect([name, job, vars["DEPLOY_ENV"]]).toEqual([name, job, stage]);
    expect([name, job, stage === "" || Boolean(vars["PRODUCTION_WORKER"])]).toEqual([name, job, true]);
    const direct = runs.filter((line) => /\b(bunx|npx)\b|\$WRANGLER|\bwrangler(?![.\w-])/.test(line));
    expect([name, job, direct]).toEqual([name, job, []]);
    const wrapped = runs.some((line) => /^bun \.github\/scripts\/deploy-wrangler\.ts (versions )?deploy/.test(line));
    expect([name, job, wrapped]).toEqual([name, job, true]);
    expect([name, job, deploys[index]?.code, deploys[index]?.spawned.length]).toEqual([name, job, 0, 1]);
  }
});
