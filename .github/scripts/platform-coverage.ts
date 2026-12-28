#!/usr/bin/env bun
/**
 * Says on each dev commit whose platform job a newer push replaced which run covers it (platform-coverage.yml, #2361).
 *
 * The hosted platform jobs keep one group per job across dev pushes (ci.yml): one runs, the newest push waits, and a
 * newer push replaces the waiting one before a runner takes it. The replaced job ends cancelled with no step run, and the
 * commit then shows only a cancelled run: nothing says that a later run tested it. Dev only moves forward, so a later dev
 * push's commit contains every earlier one, and the next run whose copy of the job completes is the one that covers it.
 *
 * When a dev push's CI run completes, each platform job of it that completed is written as a commit status on every
 * earlier dev commit whose copy of that job was replaced, walking back to the first earlier run whose copy was not. A run
 * that skipped the job is stepped over.
 *
 * Env: GITHUB_REPOSITORY, GITHUB_TOKEN (actions: read, statuses: write), RUN_ID, GITHUB_STEP_SUMMARY.
 */
import { appendFileSync } from "node:fs";

/** The jobs that hold a group across dev pushes (ci.yml), by the name GitHub gives each, matrix cells included. */
export const PLATFORM_JOB = /^(?:Install \(macOS\)|iOS|Desktop \(macOS\)|Windows private state\b)/;

export type RunJob = { name: string; conclusion: string | null; stepsRan: boolean };
export type Run = { id: number; sha: string; url: string; jobs: RunJob[] };
export type Mark = { sha: string; job: string; coveredBy: number; url: string; conclusion: string };

const COMPLETED = new Set(["success", "failure"]);
/** A job a newer push replaced while it waited: cancelled before any of its steps ran. */
const replaced = (job: RunJob | undefined): boolean => job?.conclusion === "cancelled" && !job.stepsRan;

/** The statuses `completed` writes; `earlier` holds the dev push runs before it, newest first. */
export function coverage(completed: Run, earlier: readonly Run[]): Mark[] {
  const marks: Mark[] = [];
  for (const job of completed.jobs) {
    if (!PLATFORM_JOB.test(job.name) || job.conclusion === null || !COMPLETED.has(job.conclusion)) continue;
    for (const run of earlier) {
      const copy = run.jobs.find((other) => other.name === job.name);
      if (copy?.conclusion === "skipped") continue; // Left out there: no run of it lies between, so the walk goes on.
      if (!replaced(copy)) break;
      marks.push({
        sha: run.sha,
        job: job.name,
        coveredBy: completed.id,
        url: completed.url,
        conclusion: job.conclusion,
      });
    }
  }
  return marks;
}

export const statusOf = (mark: Mark) => ({
  state: mark.conclusion === "success" ? "success" : "failure",
  context: `Platform coverage / ${mark.job}`,
  description: `Replaced by a newer push; ${mark.job} ran in run ${mark.coveredBy}: ${mark.conclusion}`.slice(0, 140),
  target_url: mark.url,
});

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`https://api.github.com/repos/${process.env["GITHUB_REPOSITORY"]}/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env["GITHUB_TOKEN"]}`, accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${response.status} ${await response.text()}`);
  return response;
}

type ApiRun = { id: number; head_sha: string; html_url: string; created_at: string };
type ApiJob = { name: string; conclusion: string | null; steps?: { conclusion: string | null }[] };

async function runOf(run: ApiRun): Promise<Run> {
  const { jobs } = (await (await api(`actions/runs/${run.id}/jobs?per_page=100&filter=latest`)).json()) as {
    jobs: ApiJob[];
  };
  return {
    id: run.id,
    sha: run.head_sha,
    url: run.html_url,
    jobs: jobs.map((job) => ({
      name: job.name,
      conclusion: job.conclusion,
      stepsRan: (job.steps ?? []).some((step) => step.conclusion !== null && step.conclusion !== "skipped"),
    })),
  };
}

async function main(): Promise<void> {
  const head = (await (await api(`actions/runs/${process.env["RUN_ID"]}`)).json()) as ApiRun;
  const query = `branch=dev&event=push&per_page=30&created=${encodeURIComponent(`<${head.created_at}`)}`;
  const { workflow_runs: before } = (await (await api(`actions/workflows/ci.yml/runs?${query}`)).json()) as {
    workflow_runs: ApiRun[];
  };
  const marks = coverage(await runOf(head), await Promise.all(before.map(runOf)));
  // One status at a time, so a failed write names its commit and stops the rest.
  for (const mark of marks) {
    // oxlint-disable-next-line no-await-in-loop -- sequential on purpose: see above
    await api(`statuses/${mark.sha}`, { method: "POST", body: JSON.stringify(statusOf(mark)) });
  }
  const lines = marks.map((mark) => `- ${mark.sha.slice(0, 8)}: ${mark.job} covered by this run (${mark.conclusion})`);
  const text = lines.length === 0 ? "No earlier dev commit had a platform job replaced." : lines.join("\n");
  console.log(text);
  if (process.env["GITHUB_STEP_SUMMARY"])
    appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `## Platform coverage\n\n${text}\n`);
}

if (import.meta.main) await main();
