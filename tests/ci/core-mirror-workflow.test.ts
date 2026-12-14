import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Step = { name?: string; if?: string; run?: string; uses?: string; env?: Record<string, string> };
type Job = {
  if?: string;
  needs?: string;
  environment?: string;
  env?: Record<string, string>;
  "runs-on"?: string;
  steps?: Step[];
};
type Workflow = { on: Record<string, unknown>; permissions?: Record<string, string>; jobs: Record<string, Job> };

const workflow = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, "..", "..", ".github", "workflows", "core-mirror.yml"), "utf8"),
) as Workflow;
const jobs = Object.values(workflow.jobs);
const mirror = workflow.jobs["mirror"];
const verify = workflow.jobs["verify"];
const steps = mirror?.steps ?? [];
const checks = verify?.steps ?? [];
const SECRET = /^(R2_|RELEASE_SIGNING_KEY|CLOUDFLARE_)/;
const at = (needle: string, list = steps) => list.findIndex((step) => (step.run ?? "").includes(needle));

test("only a maintainer's dispatch from dev runs it, with read-only repository access", () => {
  expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
  expect([verify?.if, mirror?.if]).toEqual(["github.ref == 'refs/heads/dev'", "github.ref == 'refs/heads/dev'"]);
  expect(workflow.permissions).toEqual({ contents: "read" });
  expect(mirror?.environment).toBe(
    "${{ inputs.target == 'production' && 'release-mirror' || 'release-mirror-staging' }}",
  );
});

test("the bucket and signing secrets reach only the one mirror step, never the job or a download step", () => {
  expect(jobs.every((job) => Object.keys(job.env ?? {}).every((name) => !SECRET.test(name)))).toBe(true);
  // The Mac that downloads and checks herdr's archives holds no secret and no environment (#3832).
  expect(JSON.stringify(verify)).not.toContain("secrets.");
  expect(verify?.environment).toBeUndefined();
  expect(mirror?.["runs-on"]).toBe("ubuntu-latest");
  const holders = steps.filter((step) => Object.keys(step.env ?? {}).some((name) => SECRET.test(name)));
  expect(holders.map((step) => step.name)).toEqual(["Mirror into the bucket, sign, and move core/latest"]);
  expect(holders[0]?.run).toContain("release-r2.ts core-mirror");
});

test("herdr's archives are fetched, then the macOS ones checked against herdr's codesign requirement, before anything is signed", () => {
  const fetched = at("release-r2.ts core-fetch", checks);
  const codesigned = at("codesign --verify --strict -R", checks);
  const packed = at('tar -C "$RUNNER_TEMP/core" -cf', checks);
  expect(fetched).toBeGreaterThan(-1);
  expect(codesigned).toBeGreaterThan(fetched);
  expect(packed).toBeGreaterThan(codesigned);
  // The mirror job signs only the bytes verify checked: the tar's sha256 is verify's output, checked before the mirror.
  expect(mirror?.needs).toBe("verify");
  expect(mirror?.env?.["HANDED"]).toBe("${{ needs.verify.outputs.sha256 }}");
  const handed = at('echo "$HANDED  $RUNNER_TEMP/handed/herdr-core.tar" | sha256sum --check --strict');
  expect(handed).toBeGreaterThan(-1);
  expect(at("release-r2.ts core-mirror")).toBeGreaterThan(handed);
  const check = checks[codesigned]?.run ?? "";
  expect(check).toContain('certificate leaf[subject.OU] = "2W9652Q7QR"');
  expect(check).toContain("for name in herdr-core-macos-aarch64.tar.gz herdr-core-macos-x86_64.tar.gz; do");
  expect(check).not.toContain("*");
  // Every herdr release ships the bare binary (0.1.17 ships only that); the app bundle is checked when it is there.
  expect(check).toContain('test -f "$unpacked/herdr-core" ||');
  expect(check).toContain('codesign --verify --strict -R "$requirement" "$unpacked/herdr-core"');
  expect(check).toContain('if [ -e "$unpacked/Herdr Core.app" ]; then');
  expect(check).toContain('codesign --verify --strict -R "$requirement" "$unpacked/Herdr Core.app"');
  expect(verify?.["runs-on"]).toMatch(/^macos-/);
});

test("production takes only a version staging already serves, checked before anything is downloaded", () => {
  const gate = checks.findIndex((step) => step.name === "Production takes only a version staging serves");
  expect(gate).toBeGreaterThan(-1);
  expect(checks[gate]?.if).toBe("inputs.target == 'production'");
  expect(checks[gate]?.run).toContain('curl -fsS "$staged" -o /dev/null ||');
  expect(checks[gate]?.run).toContain('staged="https://staging.get.doriterm.com/core/$VERSION/manifest.json"');
  expect(gate).toBeLessThan(at("release-r2.ts core-fetch", checks));
});

test("every action is pinned to a full commit", () => {
  const uses = [...checks, ...steps].flatMap((step) => (step.uses === undefined ? [] : [step.uses]));
  expect(uses.length).toBeGreaterThan(0);
  expect(uses.every((ref) => /@[0-9a-f]{40}$/.test(ref))).toBe(true);
});
