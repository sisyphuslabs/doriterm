import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Step = { name?: string; run?: string; uses?: string; env?: Record<string, string> };
type Job = { steps: Step[] };
type Workflow = { jobs: Record<string, Job> };

const ROOT = join(import.meta.dir, "..", "..");
const workflow = (name: string): Workflow =>
  Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", name), "utf8")) as Workflow;

const SHIPS = (step: Step): boolean =>
  (step.uses?.startsWith("actions/upload-artifact") ?? false) ||
  (step.run?.includes("zip -qrX") ?? false) ||
  (step.run?.includes("electron-builder") ?? false);

const jobs: readonly [string, string, readonly string[]][] = [
  ["deploy-web.yml", "build", ["apps/web/dist"]],
  ["release.yml", "web", ["apps/web/dist"]],
  ["release.yml", "desktop", ["apps/web/dist", "apps/desktop/dist/app"]],
];

for (const [file, jobName, dirs] of jobs) {
  test(`${file} ${jobName}: source maps go to Sentry privately and are stripped before the build ships`, () => {
    const job = workflow(file).jobs[jobName];
    if (job === undefined) throw new Error(`${file} has no ${jobName} job`);
    const build = job.steps.findIndex((step) => step.env?.["DORITERM_SENTRY_SOURCEMAPS"] === "1");
    const strip = job.steps.findIndex((step) => step.run?.includes(".github/scripts/sentry-sourcemaps.ts") ?? false);
    const ships = job.steps.findIndex(SHIPS);
    expect(build).toBeGreaterThanOrEqual(0);
    expect(strip).toBeGreaterThan(build);
    if (ships >= 0) expect(ships).toBeGreaterThan(strip);
    const stripStep = job.steps[strip];
    for (const dir of dirs) expect(stripStep?.run).toContain(`sentry-sourcemaps.ts ${dir} SENTRY_PROJECT_APP`);
    expect(stripStep?.env?.["SENTRY_AUTH_TOKEN"]).toBe("${{ secrets.SENTRY_AUTH_TOKEN }}");
    expect(job.steps[build]?.env?.["VITE_SENTRY_DSN"]).toBe("${{ secrets.SENTRY_DSN_APP }}");
  });
}

test("no DSN, token or org slug is written into a tracked workflow or config", () => {
  for (const file of ["deploy-web.yml", "release.yml"]) {
    const text = readFileSync(join(ROOT, ".github", "workflows", file), "utf8");
    expect(text).not.toMatch(/https:\/\/[0-9a-f]+@[\w.]*ingest[\w.]*sentry\.io/);
    expect(text).not.toMatch(/sntr[ysu]_[\w=]+/);
  }
});
