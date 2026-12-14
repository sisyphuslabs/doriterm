#!/usr/bin/env bun
/**
 * Uploads a build's source maps to Sentry privately, then deletes every `.map` file so none ships (#3469). With
 * SENTRY_AUTH_TOKEN, SENTRY_ORG and the named project variable set, `sentry-cli sourcemaps inject` adds debug ids to the
 * scripts and `sourcemaps upload` sends the maps under the release; without them the upload is skipped. Either way the
 * maps and any `sourceMappingURL` comment pointing at one are removed, and the run fails if one is left.
 *
 * Usage: bun .github/scripts/sentry-sourcemaps.ts <dist dir> <project variable, e.g. SENTRY_PROJECT_APP> <release>
 */
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const SENTRY_CLI = "@sentry/cli@3.8.2";
const MAP_COMMENT = /\n?\/\/# sourceMappingURL=\S+\.map\s*$/;

export function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** Deletes every `.map` under `dir` and strips map comments from its scripts; answers how many maps were removed. */
export async function stripSourceMaps(dir: string): Promise<number> {
  const files = filesUnder(dir);
  const maps = files.filter((file) => file.endsWith(".map"));
  for (const map of maps) rmSync(map);
  await Promise.all(
    files
      .filter((file) => /\.[cm]?js$/.test(file))
      .map(async (file) => {
        const text = await Bun.file(file).text();
        if (MAP_COMMENT.test(text)) await Bun.write(file, text.replace(MAP_COMMENT, "\n"));
      }),
  );
  return maps.length;
}

async function sentryCli(args: readonly string[], env: Record<string, string | undefined>): Promise<void> {
  const proc = Bun.spawn(["bunx", SENTRY_CLI, ...args], { env, stdout: "inherit", stderr: "inherit" });
  if ((await proc.exited) !== 0) throw new Error(`sentry-cli ${args[0]} ${args[1]} failed`);
}

export interface UploadPlan {
  readonly upload: boolean;
  readonly reason: string;
}

export function uploadPlan(env: Readonly<Record<string, string | undefined>>, projectVariable: string): UploadPlan {
  const missing = ["SENTRY_AUTH_TOKEN", "SENTRY_ORG", projectVariable].filter((name) => !env[name]);
  return missing.length === 0
    ? { upload: true, reason: "configured" }
    : { upload: false, reason: `skipped, not configured: ${missing.join(", ")}` };
}

if (import.meta.main) {
  const [dir, projectVariable, release] = process.argv.slice(2);
  if (dir === undefined || projectVariable === undefined || release === undefined) {
    throw new Error("usage: bun .github/scripts/sentry-sourcemaps.ts <dist dir> <project variable> <release>");
  }
  const plan = uploadPlan(process.env, projectVariable);
  if (plan.upload) {
    const env = { ...process.env, SENTRY_PROJECT: process.env[projectVariable] };
    await sentryCli(["sourcemaps", "inject", dir], env);
    await sentryCli(["sourcemaps", "upload", `--release=${release}`, dir], env);
  }
  const removed = await stripSourceMaps(dir);
  const left = filesUnder(dir).filter((file) => file.endsWith(".map"));
  if (left.length > 0) throw new Error(`source maps left in ${dir}: ${left.join(", ")}`);
  console.log(`source map upload ${plan.reason}; removed ${removed} .map file(s) from ${dir}`);
}
