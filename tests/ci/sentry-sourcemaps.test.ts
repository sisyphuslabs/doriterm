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

// The builds inject the debug ids offline and hand the maps to a sentry job, the only one with the token (#3832).
const builds: readonly [string, string, readonly string[]][] = [
  ["release.yml", "web", ["apps/web/dist"]],
  ["release.yml", "desktop", ["apps/web/dist", "apps/desktop/dist/app"]],
  ["release.yml", "desktop-mac-arm64", ["apps/web/dist", "apps/desktop/dist/app"]],
  ["release.yml", "desktop-mac-x64", ["apps/web/dist", "apps/desktop/dist/app"]],
  ["deploy-web.yml", "build", ["apps/web/dist"]],
];
const release = workflow("release.yml");

for (const [file, jobName, dirs] of builds) {
  test(`${file} ${jobName}: source maps are handed over without the token and stripped before the build ships`, () => {
    const job = workflow(file).jobs[jobName];
    if (job === undefined) throw new Error(`${file} has no ${jobName} job`);
    expect(JSON.stringify(job)).not.toContain("SENTRY_AUTH_TOKEN }}");
    const build = job.steps.findIndex((step) => step.env?.["DORITERM_SENTRY_SOURCEMAPS"] === "1");
    const prepare = job.steps.findIndex((step) => step.run?.includes("sentry-sourcemaps.ts prepare") ?? false);
    const handed = job.steps.findIndex((step) => step.uses?.startsWith("actions/upload-artifact") ?? false);
    const ships = job.steps.findIndex((step, i) => i > handed && SHIPS(step));
    expect(build).toBeGreaterThanOrEqual(0);
    expect(prepare).toBeGreaterThan(build);
    expect(handed).toBeGreaterThan(prepare);
    if (ships >= 0) expect(ships).toBeGreaterThan(prepare);
    for (const dir of dirs) expect(job.steps[prepare]?.run).toContain(`sentry-sourcemaps.ts prepare ${dir} `);
    expect(job.steps[build]?.env?.["VITE_SENTRY_DSN"]).toBe("${{ secrets.SENTRY_DSN_APP }}");
  });
}

test("release.yml's sentry job uploads every build's maps, and a release without them stays a draft", () => {
  const job = release.jobs["sentry"];
  const upload = job?.steps.find((step) => step.run?.includes("sentry-sourcemaps.ts upload"));
  expect(upload?.env?.["SENTRY_AUTH_TOKEN"]).toBe("${{ secrets.SENTRY_AUTH_TOKEN }}");
  expect(upload?.run).toContain('upload "$RUNNER_TEMP/sourcemaps" SENTRY_PROJECT_APP "doriterm-app@$VERSION"');
  const download = job?.steps.find((step) => step.uses?.startsWith("actions/download-artifact"));
  expect((download as { with?: Record<string, string> } | undefined)?.with?.["pattern"]).toBe("sourcemaps-*");
  for (const gated of ["sign", "mirror-staging"]) {
    expect((release.jobs[gated] as { needs?: string[] } | undefined)?.needs).toContain("sentry");
  }
});

test("deploy-web.yml's sentry job uploads the build's maps under the build's release, and production waits for it", () => {
  const web = workflow("deploy-web.yml");
  const upload = web.jobs["sentry"]?.steps.find((step) => step.run?.includes("sentry-sourcemaps.ts upload"));
  expect(upload?.env?.["SENTRY_AUTH_TOKEN"]).toBe("${{ secrets.SENTRY_AUTH_TOKEN }}");
  expect(upload?.env?.["RELEASE"]).toBe("${{ needs.build.outputs.release }}");
  expect(upload?.run).toContain('upload "$RUNNER_TEMP/sourcemaps" SENTRY_PROJECT_APP "$RELEASE"');
  expect((web.jobs["production"] as { needs?: string[] } | undefined)?.needs).toContain("sentry");
});

test("no DSN, token or org slug is written into a tracked workflow or config", () => {
  for (const file of ["deploy-web.yml", "release.yml"]) {
    const text = readFileSync(join(ROOT, ".github", "workflows", file), "utf8");
    expect(text).not.toMatch(/https:\/\/[0-9a-f]+@[\w.]*ingest[\w.]*sentry\.io/);
    expect(text).not.toMatch(/sntr[ysu]_[\w=]+/);
  }
});
