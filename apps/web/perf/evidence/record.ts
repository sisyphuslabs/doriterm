#!/usr/bin/env bun
/**
 * `bun run evidence` (#3459 M3): records one interaction in two builds and puts them side by side.
 *
 *   bun perf/evidence/record.ts --scenario NAME --base REF|WEB_DIST [--candidate WEB_DIST] [--browser chromium|webkit]
 *                               [--fps 120] [--at 0,8,17,25,33,50,83,133,200,300] [--slow 4] [--out DIR] [--fail-on-jump]
 *
 * --base is a git ref (built here in a scratch worktree) or a prebuilt web app; with no --candidate the web app is
 * built from this checkout. Both builds run against this checkout's e2e host on one held timeline (timeline.ts), so
 * frame N of each is the motion exactly N frames in at --fps, on any machine. Writes to --out (default
 * evidence-out/<scenario>): before/ and after/ frames with trace.json, strip.png (both rows at the --at times plus every
 * jump frame), side-by-side.mp4 (--slow times slower than captured) and summary.md. --fail-on-jump exits 1 when the
 * candidate shows a jump or a pop (analyse.ts), the frame-strip regression check. Needs ffmpeg on PATH (or $FFMPEG).
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { compose, SIDES } from "./compose.ts";
import { SCENARIOS } from "./scenarios.ts";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    scenario: { type: "string" },
    base: { type: "string" },
    candidate: { type: "string" },
    browser: { type: "string", default: "chromium" },
    fps: { type: "string", default: "120" },
    at: { type: "string", default: "0,8,17,25,33,50,83,133,200,300" },
    slow: { type: "string", default: "4" },
    out: { type: "string" },
    "fail-on-jump": { type: "boolean", default: false },
  },
});

const scenario = SCENARIOS.find((s) => s.name === values.scenario);
if (scenario === undefined)
  throw new Error(`--scenario is one of ${SCENARIOS.map((s) => s.name).join(", ")}; got ${values.scenario}`);
if (values.base === undefined) throw new Error("--base takes the git ref or the prebuilt web app to compare against");
const fps = Number(values.fps);
const slow = Number(values.slow);
if (!(fps > 0 && slow > 0)) throw new Error(`--fps and --slow must be positive, got ${values.fps} and ${values.slow}`);

const WEB = join(import.meta.dir, "../..");
const REPO = join(WEB, "../..");
const out = resolve(values.out ?? join("evidence-out", scenario.name));
const work = mkdtempSync(join(tmpdir(), "evidence-"));

async function run(command: readonly string[], cwd: string, env?: Record<string, string>): Promise<void> {
  const child = Bun.spawn([...command], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", "inherit", "inherit"],
  });
  if ((await child.exited) !== 0) throw new Error(`${command.join(" ")} failed in ${cwd}`);
}

const build = async (web: string, dist: string): Promise<string> => {
  await run(["bunx", "--bun", "vite", "build", "--outDir", dist, "--emptyOutDir"], web);
  return dist;
};

/** A prebuilt web app as it is, or the web app at a git ref, built in a scratch worktree. */
async function webDist(spec: string, label: string): Promise<string> {
  if (existsSync(join(spec, "index.html"))) return resolve(spec);
  const tree = join(work, `${label}-tree`);
  await run(["git", "worktree", "add", "--detach", tree, spec], REPO);
  try {
    await run(["bun", "install", "--frozen-lockfile"], tree);
    return await build(join(tree, "apps/web"), join(work, `${label}-dist`));
  } finally {
    await run(["git", "worktree", "remove", "--force", tree], REPO);
  }
}

try {
  const dists = {
    before: await webDist(values.base, "base"),
    after:
      values.candidate === undefined
        ? await build(WEB, join(work, "candidate-dist"))
        : await webDist(values.candidate, "candidate"),
  };
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const side of SIDES) {
    console.log(`evidence: ${scenario.name}, ${side.label} (${values.browser}, ${fps} frames a second)`);
    // oxlint-disable-next-line no-await-in-loop -- one build at a time: two would share the machine and the host's port
    await run(["bunx", "playwright", "test", "-c", "perf/evidence/playwright.config.ts"], WEB, {
      EVIDENCE_WEB_DIST: dists[side.dir],
      EVIDENCE_SCENARIO: scenario.name,
      EVIDENCE_BROWSER: values.browser,
      EVIDENCE_FPS: String(fps),
      EVIDENCE_OUT: join(out, side.dir),
      EVIDENCE_PLAYWRIGHT_DIR: join(work, `playwright-${side.dir}`),
    });
  }
  const captured = await compose({
    out,
    title: `${scenario.what} · ${values.browser} ${scenario.context.viewport.width}x${scenario.context.viewport.height}@${scenario.context.deviceScaleFactor} · ${fps} Hz`,
    fps,
    at: values.at.split(",").map(Number),
    slow,
    ffmpeg: process.env["FFMPEG"] ?? "ffmpeg",
  });
  const rows = SIDES.map(({ label }, s) => {
    const { motion } = captured[s] ?? { motion: { launchRatio: null, largestStep: 0, jumps: [] } };
    const jumps = motion.jumps.map((jump) => `${jump.kind} at ${jump.t.toFixed(1)} ms`).join(", ") || "none";
    return `| ${label} | ${motion.launchRatio?.toFixed(2) ?? "-"} | ${motion.largestStep.toFixed(1)} | ${jumps} |`;
  });
  const summary = `${scenario.what}\n\n| build | launch ratio | largest step (px) | jumps |\n|---|---|---|---|\n${rows.join("\n")}\n`;
  writeFileSync(join(out, "summary.md"), summary);
  console.log(`${summary}\nevidence: ${out}/strip.png, ${out}/side-by-side.mp4`);
  if (values["fail-on-jump"] && (captured[1]?.motion.jumps.length ?? 0) > 0) {
    console.error("evidence: the candidate jumps (see the red frames in strip.png)");
    process.exitCode = 1;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
