#!/usr/bin/env bun
/**
 * Uploads a build's source maps to Sentry privately, then deletes every `.map` file so none ships (#3469). With
 * SENTRY_AUTH_TOKEN, SENTRY_ORG and the named project variable set, `sentry-cli sourcemaps inject` adds debug ids to the
 * scripts and `sourcemaps upload` sends the maps under the release; without them the upload is skipped. Either way the
 * maps and any `sourceMappingURL` comment pointing at one are removed, and the run fails if one is left.
 *
 * Usage: bun .github/scripts/sentry-sourcemaps.ts <dist dir> <project variable, e.g. SENTRY_PROJECT_APP> <release>
 *
 * The same work in two halves, so a build job never holds the token (#3832):
 *   prepare <dist dir> <out dir>   injects the debug ids (offline, no token), copies the scripts and their maps into
 *                                  <out dir> for the upload job, then strips the maps from <dist dir>
 *   upload <dir> <project variable> <release>   sends what prepare handed over, or skips when not configured
 */
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";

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

/** The files `sourcemaps upload` needs: the scripts carrying debug ids, and their maps. */
export const HANDED_OVER = /\.(?:[cm]?js|map)$/;

/** Copies every script and map under `dir` into `out`, keeping their paths; answers how many files were copied. */
export function handOver(dir: string, out: string): number {
  const files = filesUnder(dir).filter((file) => HANDED_OVER.test(file));
  for (const file of files) {
    const target = join(out, relative(dir, file));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(file, target);
  }
  return files.length;
}

async function stripOrFail(dir: string): Promise<number> {
  const removed = await stripSourceMaps(dir);
  const left = filesUnder(dir).filter((file) => file.endsWith(".map"));
  if (left.length > 0) throw new Error(`source maps left in ${dir}: ${left.join(", ")}`);
  return removed;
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

async function prepare(dir: string, out: string): Promise<void> {
  // Offline: inject rewrites the files in place and needs no token, org or project; none is passed to it.
  const { SENTRY_AUTH_TOKEN: _token, ...env } = process.env;
  await sentryCli(["sourcemaps", "inject", dir], env);
  const copied = handOver(dir, out);
  const removed = await stripOrFail(dir);
  console.log(`injected debug ids, handed ${copied} file(s) to ${out}; removed ${removed} .map file(s) from ${dir}`);
}

async function upload(dir: string, projectVariable: string, release: string): Promise<void> {
  const plan = uploadPlan(process.env, projectVariable);
  if (plan.upload) {
    const env = { ...process.env, SENTRY_PROJECT: process.env[projectVariable] };
    await sentryCli(["sourcemaps", "upload", `--release=${release}`, dir], env);
  }
  console.log(`source map upload ${plan.reason} (${dir})`);
}

const [mode, ...rest] = process.argv.slice(2);
if (import.meta.main && mode === "prepare") {
  const [dir, out] = rest;
  if (dir === undefined || out === undefined)
    throw new Error("usage: sentry-sourcemaps.ts prepare <dist dir> <out dir>");
  await prepare(dir, out);
} else if (import.meta.main && mode === "upload") {
  const [dir, projectVariable, release] = rest;
  if (dir === undefined || projectVariable === undefined || release === undefined) {
    throw new Error("usage: sentry-sourcemaps.ts upload <dir> <project variable> <release>");
  }
  await upload(dir, projectVariable, release);
} else if (import.meta.main) {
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
  const removed = await stripOrFail(dir);
  console.log(`source map upload ${plan.reason}; removed ${removed} .map file(s) from ${dir}`);
}
