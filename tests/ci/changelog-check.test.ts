import { afterEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { evaluate } from "./gh-expression.ts";

type Step = { name?: string; run?: string; uses?: string; env?: Record<string, string> };
type Workflow = {
  on: { pull_request?: { types?: string[] } };
  permissions?: Record<string, string>;
  jobs: Record<string, { name?: string; steps: Step[] }>;
};

const ROOT = join(import.meta.dir, "..", "..");
const SCRIPTS = join(ROOT, ".github", "scripts");
// The check and the fragment rules it imports.
const SCRIPT_FILES = ["changelog-check.ts", "changelog-fragments.ts"];

// A repository of the test's own, with no global or system git config, so no hook or setting of the machine leaks in.
const GIT_ENV = {
  PATH: process.env["PATH"] ?? "",
  HOME: tmpdir(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function git(dir: string, ...args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd: dir, env: GIT_ENV, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`git ${args.join(" ")}: ${err}`);
  return out.trim();
}

function write(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

const BASE_CHANGELOG =
  "# Changelog\n\n## Unreleased\n\n### Terminals\n\n- Already there. (#1)\n\n## v1.0.0\n\n- First. (#0)\n";

/** A repository whose base commit holds `atBase` too, then one commit with `change` written and `remove` deleted. */
async function repo(
  change: Record<string, string>,
  { atBase = {}, remove = [] }: { atBase?: Record<string, string>; remove?: string[] } = {},
): Promise<{ dir: string; base: string }> {
  const dir = mkdtempSync(join(tmpdir(), "changelog-check-"));
  dirs.push(dir);
  await git(dir, "init", "-q", "-b", "dev");
  write(dir, { "CHANGELOG.md": BASE_CHANGELOG, "apps/web/src/app.ts": "export {};\n", "README.md": "x\n", ...atBase });
  mkdirSync(join(dir, ".github", "scripts"), { recursive: true });
  for (const name of SCRIPT_FILES) copyFileSync(join(SCRIPTS, name), join(dir, ".github", "scripts", name));
  await git(dir, "add", "-A");
  await git(dir, "commit", "-q", "-m", "base");
  const base = await git(dir, "rev-parse", "HEAD");
  write(dir, change);
  for (const path of remove) rmSync(join(dir, path));
  await git(dir, "add", "-A");
  await git(dir, "commit", "-q", "-m", "change");
  return { dir, base };
}

async function check(dir: string, base: string, labels: string[] = []): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn([process.execPath, join(dir, ".github", "scripts", "changelog-check.ts"), base], {
    cwd: dir,
    env: { ...GIT_ENV, PR_LABELS: JSON.stringify(labels) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, out: out + err };
}

test("a user-facing change with no Unreleased line fails, naming the paths", async () => {
  const { dir, base } = await repo({ "apps/web/src/app.ts": "export const a = 1;\n" });
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("apps/web/src/app.ts");
  expect(result.out).toContain("no-changelog");
});

test("a user-facing change with a new Unreleased line passes", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.ts": "export const a = 1;\n",
    "CHANGELOG.md": BASE_CHANGELOG.replace("- Already there. (#1)\n", "- Already there. (#1)\n- New for users. (#2)\n"),
  });
  expect((await check(dir, base)).code).toBe(0);
});

test("a line added under a released section does not count as an Unreleased line", async () => {
  const { dir, base } = await repo({
    "packages/ui/src/button.tsx": "export {};\n",
    "CHANGELOG.md": BASE_CHANGELOG.replace("- First. (#0)\n", "- First. (#0)\n- Sneaked in. (#2)\n"),
  });
  expect((await check(dir, base)).code).toBe(1);
});

test("a Playwright config is test configuration, so it needs no changelog line", async () => {
  const { dir, base } = await repo({
    "apps/web/playwright.config.ts": "export default {};\n",
    "apps/web/playwright.config.mjs": "export default {};\n",
  });
  expect((await check(dir, base)).code).toBe(0);
});

test("a Playwright config called something else is still user-facing", async () => {
  const { dir, base } = await repo({ "apps/web/playwright.helpers.ts": "export {};\n" });
  expect((await check(dir, base)).code).toBe(1);
});

test("the no-changelog label exempts an internal change", async () => {
  const { dir, base } = await repo({ "apps/web/src/app.ts": "export const a = 1;\n" });
  expect((await check(dir, base, ["review-queued", "no-changelog"])).code).toBe(0);
});

test("a path git would quote, such as one with Hangul in it, still counts as user-facing", async () => {
  const { dir, base } = await repo({ "apps/web/src/한글.ts": "export {};\n" });
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("apps/web/src/한글.ts");
});

test("a file moved out of the app into testing/ counts by the path it left", async () => {
  const { dir, base } = await repo({ "README.md": "z\n" });
  mkdirSync(join(dir, "apps", "web", "src", "testing"));
  await git(dir, "mv", "apps/web/src/app.ts", "apps/web/src/testing/app.ts");
  await git(dir, "commit", "-q", "-m", "move");
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("apps/web/src/app.ts");
});

test("tests, e2e specs, fixtures, docs and CI files need no line", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.test.ts": "x\n",
    "apps/web/e2e/tabs.e2e.ts": "x\n",
    "apps/host/src/testing/fake.ts": "x\n",
    "packages/mesh/test/fixtures/a.json": "{}\n",
    "packages/ui/showcase/data.ts": "x\n",
    "packages/ui/README.md": "x\n",
    "tests/ci/a.test.ts": "x\n",
    ".github/workflows/ci.yml": "x\n",
    "docs/a.md": "x\n",
    "README.md": "y\n",
  });
  const result = await check(dir, base);
  expect(result).toEqual({ code: 0, out: expect.stringContaining("no user-facing") });
});

test("a test-support helper is test code, so it needs no line (#1904)", async () => {
  const { dir, base } = await repo({
    "apps/web/src/terminal/long-press-harness.test-support.ts": "x\n",
    "apps/web/src/connection/direct-forward.test-support.tsx": "x\n",
  });
  const result = await check(dir, base);
  expect(result).toEqual({ code: 0, out: expect.stringContaining("no user-facing") });
});

test("a file named like test support but not a test helper is still user-facing", async () => {
  const { dir, base } = await repo({ "apps/web/src/test-support.ts": "export {};\n" });
  expect((await check(dir, base)).code).toBe(1);
});

test("a release pull request that moves Unreleased into a new version section passes", async () => {
  const { dir, base } = await repo({
    "apps/desktop/package.json": '{ "version": "1.1.0" }\n',
    "CHANGELOG.md": BASE_CHANGELOG.replace(
      "## Unreleased\n\n### Terminals\n\n- Already there. (#1)\n",
      "## Unreleased\n\n## v1.1.0 - 2026-11-06\n\n### Terminals\n\n- Already there. (#1)\n",
    ),
  });
  expect((await check(dir, base)).code).toBe(0);
});

test("an empty release heading does not stand in for an Unreleased line", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.ts": "export const a = 1;\n",
    "CHANGELOG.md": BASE_CHANGELOG.replace("## v1.0.0\n", "## v9.9.9\n\n## v1.0.0\n"),
  });
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("v9.9.9");
});

test("a release section whose version apps/desktop/package.json does not set is not a release", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.ts": "export const a = 1;\n",
    "CHANGELOG.md": BASE_CHANGELOG.replace(
      "## Unreleased\n\n### Terminals\n\n- Already there. (#1)\n",
      "## Unreleased\n\n## v1.1.0 - 2026-11-06\n\n### Terminals\n\n- Already there. (#1)\n",
    ),
  });
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("apps/desktop/package.json");
});

test("a release section that leaves Unreleased as it was is not a release", async () => {
  const { dir, base } = await repo({
    "apps/desktop/package.json": '{ "version": "1.1.0" }\n',
    "apps/web/src/app.ts": "export const a = 1;\n",
    "CHANGELOG.md": BASE_CHANGELOG.replace("## v1.0.0\n", "## v1.1.0\n\n- Written here instead. (#2)\n\n## v1.0.0\n"),
  });
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("Already there");
});

const FRAGMENT = "### Terminals\n\n- New for users. (#2)\n";
const FRAGMENT_3 = "### Terminals\n\n- From a fragment. (#3)\n";
const RELEASED = BASE_CHANGELOG.replace(
  "## Unreleased\n\n### Terminals\n\n- Already there. (#1)\n",
  "## Unreleased\n\n## v1.1.0 - 2026-11-08\n\n### Terminals\n\n- Already there. (#1)\n- From a fragment. (#3)\n",
);

test("a user-facing change with a fragment in changes/unreleased passes", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.ts": "export const a = 1;\n",
    "changes/unreleased/2.md": FRAGMENT,
  });
  const result = await check(dir, base);
  expect(result.code).toBe(0);
  expect(result.out).toContain("changes/unreleased/2.md");
});

test("a fragment the release cannot place fails, naming the file and the line, even with the label", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.ts": "export const a = 1;\n",
    "changes/unreleased/2.md": "- No heading above this line. (#2)\n",
  });
  const results = await Promise.all([[], ["no-changelog"]].map((labels) => check(dir, base, labels)));
  for (const result of results) {
    expect(result.code).toBe(1);
    expect(result.out).toContain("changes/unreleased/2.md line 1");
  }
});

test("a fragment that is not named <pr-number>.md or a lowercase branch slug fails", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.ts": "export const a = 1;\n",
    "changes/unreleased/My Fix.md": FRAGMENT,
  });
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("<pr-number>.md");
});

test("a release pull request that writes the fragments into its section and deletes them passes", async () => {
  const { dir, base } = await repo(
    { "apps/desktop/package.json": '{ "version": "1.1.0" }\n', "CHANGELOG.md": RELEASED },
    {
      atBase: { "apps/desktop/package.json": '{ "version": "1.0.0" }\n', "changes/unreleased/3.md": FRAGMENT_3 },
      remove: ["changes/unreleased/3.md"],
    },
  );
  expect((await check(dir, base)).code).toBe(0);
});

test("a release pull request that leaves fragments behind is not a release", async () => {
  const { dir, base } = await repo(
    { "apps/desktop/package.json": '{ "version": "1.1.0" }\n', "CHANGELOG.md": RELEASED },
    { atBase: { "apps/desktop/package.json": '{ "version": "1.0.0" }\n', "changes/unreleased/3.md": FRAGMENT_3 } },
  );
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("changes/unreleased/3.md");
  expect(result.out).toContain("changelog-assemble.ts");
});

const HAND_MADE = BASE_CHANGELOG.replace("## v1.0.0\n", "## v9.9.9\n\n- Hand-made. (#2)\n\n## v1.0.0\n");

test("a hand-made release section is refused even when a fragment or the label covers the change (#1270)", async () => {
  const { dir, base } = await repo({
    "apps/web/src/app.ts": "export const a = 1;\n",
    "changes/unreleased/2.md": FRAGMENT,
    "CHANGELOG.md": HAND_MADE,
  });
  const results = await Promise.all([[], ["no-changelog"]].map((labels) => check(dir, base, labels)));
  for (const result of results) {
    expect(result.code).toBe(1);
    expect(result.out).toContain("v9.9.9");
  }
});

test("a release pull request that adds its own fragment leaves it behind, so it is not a release (#1270)", async () => {
  const { dir, base } = await repo(
    {
      "apps/desktop/package.json": '{ "version": "1.1.0" }\n',
      "CHANGELOG.md": RELEASED,
      "changes/unreleased/4.md": FRAGMENT,
    },
    {
      atBase: { "apps/desktop/package.json": '{ "version": "1.0.0" }\n', "changes/unreleased/3.md": FRAGMENT_3 },
      remove: ["changes/unreleased/3.md"],
    },
  );
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("changes/unreleased/4.md");
});

const BACKFILLED = (changelog: string): string => `${changelog}\n## v0.9.0\n\n- Backfilled. (#4)\n`;

const AT_1_0_0 = { "apps/desktop/package.json": '{ "version": "1.0.0" }\n' };

test("a section for a version older than the base's is a backfill, not a release, so it passes beside one (#1194)", async () => {
  const [docsOnly, withRelease] = await Promise.all([
    repo({ "CHANGELOG.md": BACKFILLED(BASE_CHANGELOG) }, { atBase: AT_1_0_0 }),
    repo(
      { "apps/desktop/package.json": '{ "version": "1.1.0" }\n', "CHANGELOG.md": BACKFILLED(RELEASED) },
      { atBase: { ...AT_1_0_0, "changes/unreleased/3.md": FRAGMENT_3 }, remove: ["changes/unreleased/3.md"] },
    ),
  ]);
  const results = await Promise.all([check(docsOnly.dir, docsOnly.base), check(withRelease.dir, withRelease.base)]);
  expect(results.map(({ code }) => code)).toEqual([0, 0]);
});

test("a backfill is no changelog line for a user-facing change, and an empty one is refused (#1194)", async () => {
  const [alone, empty] = await Promise.all([
    repo(
      { "apps/web/src/app.ts": "export const a = 1;\n", "CHANGELOG.md": BACKFILLED(BASE_CHANGELOG) },
      { atBase: AT_1_0_0 },
    ),
    repo({ "CHANGELOG.md": `${BASE_CHANGELOG}\n## v0.9.0\n` }, { atBase: AT_1_0_0 }),
  ]);
  const [unlined, refused] = await Promise.all([
    check(alone.dir, alone.base),
    check(empty.dir, empty.base, ["no-changelog"]),
  ]);
  expect(unlined.code).toBe(1);
  expect(refused.code).toBe(1);
  expect(refused.out).toContain("v0.9.0: it has no lines");
});

test("a pull request that adds two release sections is refused for the one it does not set (#1194)", async () => {
  const { dir, base } = await repo(
    {
      "apps/desktop/package.json": '{ "version": "1.2.0" }\n',
      "CHANGELOG.md": RELEASED.replace(
        "## v1.1.0 - 2026-11-08\n",
        "## v1.2.0\n\n- Two. (#5)\n\n## v1.1.0 - 2026-11-08\n",
      ),
    },
    {
      atBase: { "apps/desktop/package.json": '{ "version": "1.0.0" }\n', "changes/unreleased/3.md": FRAGMENT_3 },
      remove: ["changes/unreleased/3.md"],
    },
  );
  const result = await check(dir, base, ["no-changelog"]);
  expect(result.code).toBe(1);
  expect(result.out).toContain("v1.1.0: this pull request does not set version 1.1.0");
});

test("a release section must hold every line Unreleased gave up, not just one of them (#1190)", async () => {
  const twoLines = BASE_CHANGELOG.replace("- Already there. (#1)\n", "- Already there. (#1)\n- Also there. (#3)\n");
  const { dir, base } = await repo(
    {
      "apps/desktop/package.json": '{ "version": "1.1.0" }\n',
      "CHANGELOG.md": BASE_CHANGELOG.replace(
        "## Unreleased\n\n### Terminals\n\n- Already there. (#1)\n",
        "## Unreleased\n\n## v1.1.0 - 2026-11-06\n\n### Terminals\n\n- Already there. (#1)\n",
      ),
    },
    { atBase: { "apps/desktop/package.json": '{ "version": "1.0.0" }\n', "CHANGELOG.md": twoLines } },
  );
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("Also there. (#3)");
});

const released = (lines: string): string =>
  BASE_CHANGELOG.replace("- Already there. (#1)\n\n", `\n## v1.1.0\n\n- Already there. (#1)\n${lines}\n\n`);

/** dev with a fragment of its own, and v1.1.0 merged into it from a release branch, as docs/releasing.md step 5 does. */
async function broughtBack(
  tag: string | undefined,
  section = "- Shipped. (#5)",
): Promise<{ dir: string; base: string }> {
  const { dir, base: root } = await repo({ "changes/unreleased/9.md": "### Terminals\n\n- Not out yet. (#9)\n" });
  const base = await git(dir, "rev-parse", "HEAD");
  await git(dir, "switch", "-q", "-c", "release/v1.1.0", root);
  write(dir, { "CHANGELOG.md": released("- Shipped. (#5)"), "apps/desktop/package.json": '{ "version": "1.1.0" }\n' });
  await git(dir, "add", "-A");
  await git(dir, "commit", "-q", "-m", "release");
  if (tag !== undefined) await git(dir, "tag", tag);
  await git(dir, "switch", "-q", "dev");
  await git(dir, "merge", "-q", "--no-ff", "--no-commit", "release/v1.1.0");
  write(dir, { "CHANGELOG.md": released(section) });
  await git(dir, "add", "-A");
  await git(dir, "commit", "-q", "-m", "back");
  return { dir, base };
}

test("a tagged release brought back to dev passes while a fragment of dev still waits", async () => {
  const { dir, base } = await broughtBack("v1.1.0");
  expect(await check(dir, base)).toMatchObject({ code: 0 });
});

test.each([
  ["has no tag", undefined, "- Shipped. (#5)"],
  ["is tagged as another version", "v1.0.9", "- Shipped. (#5)"],
  ["does not hold the lines that were tagged", "v1.1.0", "- Told otherwise. (#5)"],
])("a release brought back that %s is held to a release's rules", async (_why, tag, section) => {
  const { dir, base } = await broughtBack(tag, section);
  const result = await check(dir, base);
  expect(result.code).toBe(1);
  expect(result.out).toContain("changes/unreleased/9.md still wait");
});

test("the Changelog workflow runs the check on every pull request event a label can change", () => {
  const workflow = Bun.YAML.parse(
    readFileSync(join(ROOT, ".github", "workflows", "changelog.yml"), "utf8"),
  ) as Workflow;
  expect(workflow.on.pull_request?.types).toEqual(
    expect.arrayContaining(["opened", "synchronize", "reopened", "ready_for_review", "labeled", "unlabeled"]),
  );
  expect(workflow.permissions).toEqual({ contents: "read" });
  const job = workflow.jobs["changelog"];
  // A draft skips it under another name (dev-push-queue.test.ts); a ready pull request reports it as Changelog.
  const ready = { github: { event: { pull_request: { draft: false } } } };
  expect(evaluate(job?.name ?? "", { contexts: ready })).toBe("Changelog");
  const step = job?.steps.find((candidate) => candidate.run?.includes("changelog-check.ts"));
  expect(step?.run).toBe('bun .github/scripts/changelog-check.ts "$BASE_SHA"');
  expect(step?.env?.["PR_LABELS"]).toContain("toJSON(github.event.pull_request.labels.*.name)");
});
