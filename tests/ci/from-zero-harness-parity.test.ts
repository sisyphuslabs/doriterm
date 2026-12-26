import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { e2eWorkers } from "../../apps/web/scripts/e2e-workers.ts";
import { CHECK_STEP, E2E_LINE, guideEnv, guideScript, guideSteps, parseE2eShard, TWO_RUNS_LINE } from "./from-zero.ts";

const ROOT = join(import.meta.dir, "..", "..");
const WEB = join(ROOT, "apps", "web");
const WORKFLOW_PATH = join(ROOT, ".github", "workflows", "from-zero.yml");
const GUIDE_PATH = join(ROOT, "CONTRIBUTING.md");
const REV = "0123456789abcdef0123456789abcdef01234567";

interface ResolvedWorkers {
  readonly workers: number;
  readonly cores: number;
}

interface ContributorJob {
  readonly "runs-on"?: string;
  readonly strategy?: {
    readonly "fail-fast"?: boolean;
    readonly matrix?: { readonly shard?: readonly number[] };
  };
  readonly steps?: readonly { readonly run?: string; readonly env?: Readonly<Record<string, string>> }[];
}

interface FromZeroWorkflow {
  readonly on?: { readonly pull_request?: { readonly paths?: readonly string[] } };
  readonly jobs?: Readonly<Record<string, ContributorJob>>;
}

async function resolvePlaywrightWorkers(env: Record<string, string>, cpuMask?: string): Promise<ResolvedWorkers> {
  const probe = [
    'import { availableParallelism } from "node:os";',
    'import config from "./playwright.config.ts";',
    "console.log(JSON.stringify({ workers: config.workers, cores: availableParallelism() }));",
  ].join(" ");
  const bunCmd = [process.execPath, "-e", probe];
  const argv = cpuMask !== undefined && process.platform === "linux" ? ["taskset", "-c", cpuMask, ...bunCmd] : bunCmd;
  const proc = Bun.spawn(argv, { cwd: WEB, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`playwright.config.ts probe failed (exit ${code}): ${stderr}`);
  const line = stdout.trim().split("\n").at(-1) ?? "";
  return JSON.parse(line) as ResolvedWorkers;
}

function realFromZeroEnv(home: string): Record<string, string> {
  const env = guideEnv(home, { ...process.env, CI: "true", GITHUB_ACTIONS: "true" });
  return { ...env, PATH: `${dirname(process.execPath)}:${env["PATH"] ?? ""}` };
}

test("real From zero guideEnv resolves the exact same Playwright worker count as CI (#2390, #4526)", async () => {
  const home = mkdtempSync(join(tmpdir(), "from-zero-workers-"));
  try {
    const fromZeroEnv = realFromZeroEnv(home);
    expect(fromZeroEnv["CI"]).toBeUndefined();
    const ciEnv: Record<string, string> = { ...fromZeroEnv, CI: "1" };

    if (process.platform === "linux" && Bun.which("taskset") !== null) {
      const [fromZero4c, ci4c] = await Promise.all([
        resolvePlaywrightWorkers(fromZeroEnv, "0-3"),
        resolvePlaywrightWorkers(ciEnv, "0-3"),
      ]);
      expect(fromZero4c.cores).toBe(4);
      expect(ci4c.cores).toBe(4);
      expect(fromZero4c.workers).toBe(2);
      expect(fromZero4c.workers).toBe(ci4c.workers);
    }

    const [fromZeroHost, ciHost] = await Promise.all([
      resolvePlaywrightWorkers(fromZeroEnv),
      resolvePlaywrightWorkers(ciEnv),
    ]);
    expect(fromZeroHost.workers).toBe(e2eWorkers(fromZeroHost.cores));
    expect(fromZeroHost.workers).toBe(ciHost.workers);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("From zero workflow shards contributor Web e2e and triggers on Playwright worker-config changes (#2390)", () => {
  const workflow = Bun.YAML.parse(readFileSync(WORKFLOW_PATH, "utf8")) as FromZeroWorkflow;
  const contributor = workflow.jobs?.["contributor"];
  const shards = contributor?.strategy?.matrix?.shard ?? [];
  expect(shards).toEqual([1, 2, 3, 4]);
  expect(contributor?.strategy?.["fail-fast"]).toBe(false);

  const guideStep = contributor?.steps?.find((step) => step.run?.includes("bun tests/ci/from-zero.ts CONTRIBUTING.md"));
  expect(guideStep?.env?.["FROM_ZERO_E2E_SHARD"]).toBe(`\${{ matrix.shard }}/${shards.length}`);

  const paths = workflow.on?.pull_request?.paths ?? [];
  expect(paths).toContain("apps/web/playwright.config.ts");
  expect(paths).toContain("apps/web/scripts/e2e-workers.ts");
});

test("guideScript splits CONTRIBUTING.md across FROM_ZERO_E2E_SHARD while keeping clean-room setup on every shard", () => {
  const steps = guideSteps(readFileSync(GUIDE_PATH, "utf8"));
  const shard1 = guideScript(steps, REV, parseE2eShard("1/4"));
  const shard2 = guideScript(steps, REV, parseE2eShard("2/4"));

  expect(shard1).toContain(CHECK_STEP);
  expect(shard1).toContain(`${E2E_LINE} --shard=1/4`);
  expect(shard1).toContain(TWO_RUNS_LINE);

  expect(shard2).not.toContain(`\n${CHECK_STEP}\n`);
  expect(shard2).toContain(`${E2E_LINE} --shard=2/4`);
  expect(shard2).not.toContain(TWO_RUNS_LINE);
  expect(shard2).toContain("bun install --frozen-lockfile");
  expect(shard2).toContain("bunx playwright install --with-deps chromium");

  expect(parseE2eShard(undefined)).toBeUndefined();
  expect(() => parseE2eShard("0/4")).toThrow();
  expect(() => parseE2eShard("5/4")).toThrow();
  expect(() => parseE2eShard("1/1")).toThrow();
});
