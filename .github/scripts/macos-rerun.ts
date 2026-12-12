#!/usr/bin/env bun
/**
 * Re-runs a dev CI run once when it failed only because GitHub never gave its macOS jobs a hosted runner
 * (macos-rerun.yml). GitHub cancels such a job after about 15 minutes with the annotation "The job was not acquired by
 * Runner of type hosted even after multiple attempts" and no failed step; the run then fails, and Deploy web, which
 * deploys only a dev commit whose whole CI run is green (#3103), ships nothing until someone re-runs the job by hand.
 *
 * The re-run happens only on the run's first attempt, and only when every failed or cancelled job is a macOS job that
 * was never acquired and has no failed step: any other failure, or a second loss, stays red for a person to read.
 *
 * Env: GITHUB_REPOSITORY, GITHUB_TOKEN (actions: write), RUN_ID, RUN_ATTEMPT, GITHUB_STEP_SUMMARY.
 */
import { appendFileSync } from "node:fs";

export const NOT_ACQUIRED = "was not acquired by Runner of type hosted";

export type Job = {
  id: number;
  name: string;
  labels: string[];
  conclusion: string | null;
  stepConclusions: (string | null)[];
  annotations: string[];
};

export type Plan = { rerun: true; jobs: string[] } | { rerun: false; reason: string };

const PASSED = new Set(["success", "skipped", "neutral"]);
const isMacos = (job: Job): boolean => job.labels.some((label) => label.startsWith("macos"));
const notAcquired = (job: Job): boolean =>
  !job.stepConclusions.includes("failure") && job.annotations.some((message) => message.includes(NOT_ACQUIRED));

export function planRerun(attempt: number, jobs: Job[]): Plan {
  if (attempt !== 1) return { rerun: false, reason: `attempt ${attempt}: the one automatic re-run was already used` };
  const failed = jobs.filter((job) => job.conclusion !== null && !PASSED.has(job.conclusion));
  if (failed.length === 0) return { rerun: false, reason: "no job failed" };
  const other = failed.filter((job) => !(isMacos(job) && notAcquired(job)));
  if (other.length > 0) {
    return {
      rerun: false,
      reason: `not only a runner loss: ${other.map((job) => `${job.name} (${job.conclusion})`).join(", ")}`,
    };
  }
  return { rerun: true, jobs: failed.map((job) => job.name) };
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`https://api.github.com/repos/${process.env["GITHUB_REPOSITORY"]}/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env["GITHUB_TOKEN"]}`, accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${response.status} ${await response.text()}`);
  return response;
}

type ApiJob = {
  id: number;
  name: string;
  labels: string[];
  conclusion: string | null;
  steps?: { conclusion: string | null }[];
};

async function main(): Promise<void> {
  const runId = process.env["RUN_ID"];
  const attempt = Number(process.env["RUN_ATTEMPT"]);
  const listed = (await (await api(`actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`)).json()) as {
    jobs: ApiJob[];
  };
  const jobs: Job[] = await Promise.all(
    listed.jobs.map(async (job) => {
      const failed = job.conclusion !== null && !PASSED.has(job.conclusion);
      const annotations = failed
        ? ((await (await api(`check-runs/${job.id}/annotations`)).json()) as { message: string }[]).map(
            (a) => a.message,
          )
        : [];
      return {
        id: job.id,
        name: job.name,
        labels: job.labels,
        conclusion: job.conclusion,
        stepConclusions: (job.steps ?? []).map((step) => step.conclusion),
        annotations,
      };
    }),
  );
  const plan = planRerun(attempt, jobs);
  const line = plan.rerun
    ? `Re-ran the failed jobs of CI run ${runId} (attempt ${attempt}): ${plan.jobs.join(", ")} never got a macOS runner.`
    : `No automatic re-run of CI run ${runId}: ${plan.reason}.`;
  if (plan.rerun) await api(`actions/runs/${runId}/rerun-failed-jobs`, { method: "POST" });
  console.log(line);
  if (process.env["GITHUB_STEP_SUMMARY"])
    appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `## macOS runner loss\n\n${line}\n`);
}

if (import.meta.main) await main();
