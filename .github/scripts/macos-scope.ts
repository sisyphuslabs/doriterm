#!/usr/bin/env bun
/**
 * Decides which macOS jobs a dev CI run needs (ci.yml's macos-scope job, #3166). GitHub's hosted macOS arm64 capacity
 * is scarce, and a job that never gets a runner fails the run that Deploy web needs green (#3103), so a macOS job runs
 * on a Mac only when the commit can reach what it builds. Otherwise it runs on Linux, skips its steps and reports
 * success with "skipped: no desktop/iOS change". Shared inputs (the workspaces, patches, the lockfile, root configs and
 * CI itself) run every target, and so does any commit whose changes cannot be read. Nightly and manual runs compare
 * the last day for Desktop and always run the other targets.
 *
 * A pull request is decided the same way from what it changes against its base, so a pull request that reaches the
 * desktop app runs Desktop and Desktop (macOS) before it can merge (#3330: a desktop change once merged with neither).
 *
 * Env: EVENT (push, pull_request or schedule), BEFORE (a push's base commit, a pull request's base), GITHUB_OUTPUT,
 * GITHUB_STEP_SUMMARY.
 */
import { appendFileSync } from "node:fs";

export const TARGETS = ["desktop", "ios", "install"] as const;
export type Target = (typeof TARGETS)[number];

export const SHARED_INPUTS = [
  /^packages\//,
  /^patches\//,
  /^bun\.lock$/,
  /^package\.json$/,
  /^tsconfig[\w.]*\.json$/,
  /^bunfig\.toml$/,
  /^\.github\/workflows\/ci\.yml$/,
  /^\.github\/scripts\/macos-scope\.ts$/,
];

export const TARGET_INPUTS: Record<Target, RegExp[]> = {
  desktop: [/^apps\/desktop\//, /^apps\/web\//, /^apps\/host\//],
  ios: [/^apps\/mobile\//, /^apps\/web\//],
  install: [/^apps\/host\//, /^apps\/desktop\//, /^\.github\/scripts\/install-smoke\.sh$/],
};

export type Scope = Record<Target, boolean>;

const all = (value: boolean): Scope => ({ desktop: value, ios: value, install: value });

/** `changed` is null when the commit's changes could not be read. */
export function scope(event: string, changed: string[] | null): Scope {
  if (changed === null) return all(true);
  const hits = (patterns: RegExp[]): boolean => changed.some((path) => patterns.some((pattern) => pattern.test(path)));
  if (hits(SHARED_INPUTS)) return all(true);
  if (event === "schedule" || event === "workflow_dispatch") {
    // The nightly is also the safety net for new build inputs not listed above (#3166).
    const unrelated = /^(?:docs\/|apps\/(?:mobile|landing|relay)\/|[^/]+\.md$)/;
    return { ...all(true), desktop: changed.some((path) => !unrelated.test(path)) };
  }
  return { desktop: hits(TARGET_INPUTS.desktop), ios: hits(TARGET_INPUTS.ios), install: hits(TARGET_INPUTS.install) };
}

function changedPaths(before: string | undefined): string[] | null {
  if (!before || /^0+$/.test(before)) return null;
  const fetched = Bun.spawnSync(["git", "fetch", "--no-tags", "--depth=1", "origin", before]);
  if (fetched.exitCode !== 0) return null;
  const diff = Bun.spawnSync(["git", "diff", "--no-renames", "--name-only", before, "HEAD"]);
  if (diff.exitCode !== 0) return null;
  return diff.stdout.toString().split("\n").filter(Boolean);
}

if (import.meta.main) {
  const changed = changedPaths(process.env["BEFORE"]);
  const decided = scope(process.env["EVENT"] ?? "", changed);
  const lines = TARGETS.map((target) => `${target}=${decided[target]}`);
  console.log(changed === null ? "every macOS target runs (unreadable changes)" : changed.join("\n"));
  console.log(lines.join("\n"));
  if (process.env["GITHUB_OUTPUT"]) appendFileSync(process.env["GITHUB_OUTPUT"], `${lines.join("\n")}\n`);
  if (process.env["GITHUB_STEP_SUMMARY"]) {
    appendFileSync(
      process.env["GITHUB_STEP_SUMMARY"],
      `## macOS scope\n\n${lines.map((line) => `- ${line}`).join("\n")}\n`,
    );
  }
}
