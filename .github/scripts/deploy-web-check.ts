#!/usr/bin/env bun
/**
 * The check job of Deploy web (deploy-web.yml): waits for CI's Check job on the candidate commit (typecheck, lint,
 * format, the unit tests and the web build) and outputs passed=true only when it succeeded (#3296). Production does not
 * wait for the e2e suites or the platform jobs (Desktop, macOS, Windows, Android, iOS); those run after the merge and a
 * red there is handled after the fact. #3103 (production served a commit no check had passed) stays covered: no Check,
 * no production. A Check that failed, or a CI run that ended before its Check passed, is a skip; the newest commit whose
 * Check passes wins.
 *
 * Env: HEAD_SHA, RUN_ID (the CI run of a workflow_run), GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_OUTPUT and
 * GITHUB_STEP_SUMMARY.
 */
import { env, field, type Io, output, poll, realIo, summary, type Timing } from "./deploy-web-gate.ts";

/** The CI job production waits for: its name on a dev push. */
export const CHECK_JOB = "Check";

/** A CI run and its Check job as the Actions API reports them; check is undefined while the run has no such job. */
export interface CiState {
  readonly run: { readonly status: string; readonly conclusion: string | null } | undefined;
  readonly check: { readonly status: string; readonly conclusion: string | null } | undefined;
}

export type Verdict = { readonly kind: "pass" | "fail" | "wait"; readonly reason: string };

export function checkVerdict({ run, check: job }: CiState): Verdict {
  if (job?.status === "completed")
    return job.conclusion === "success"
      ? { kind: "pass", reason: "CI's Check job passed" }
      : { kind: "fail", reason: `CI's Check job ended ${job.conclusion ?? "without a conclusion"}` };
  if (run === undefined) return { kind: "wait", reason: "CI has no run for this commit yet" };
  if (run.status === "completed")
    return {
      kind: "fail",
      reason: `CI's run ended ${run.conclusion ?? "without a conclusion"} before its Check passed`,
    };
  return { kind: "wait", reason: `CI's Check job is ${job?.status ?? "not started"}` };
}

export interface CiTarget {
  readonly repository: string;
  readonly token: string;
  /** The CI run a workflow_run event names; without it, the newest CI run of a dev push for sha. */
  readonly runId: string;
  readonly sha: string;
}

async function api(io: Io, target: CiTarget, path: string): Promise<unknown> {
  const url = `https://api.github.com/repos/${target.repository}/${path}`;
  const response = await io.fetch(url, {
    headers: { authorization: `Bearer ${target.token}`, accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`deploy-web-check.ts: ${url} -> ${response.status} ${await response.text()}`);
  return response.json();
}

const status = (value: unknown): { status: string; conclusion: string | null } => ({
  status: String(field(value, "status")),
  conclusion: typeof field(value, "conclusion") === "string" ? String(field(value, "conclusion")) : null,
});

/** One read of CI's run for the target and of that run's Check job (its latest attempt). */
export async function readCi(io: Io, target: CiTarget): Promise<CiState & { runId: string }> {
  let runId = target.runId;
  let run: CiState["run"];
  if (runId === "") {
    const runs = await api(io, target, `actions/workflows/ci.yml/runs?head_sha=${target.sha}&event=push&per_page=1`);
    const newest: unknown = (field(runs, "workflow_runs") as unknown[] | undefined)?.[0];
    if (newest === undefined) return { run: undefined, check: undefined, runId };
    runId = String(field(newest, "id"));
    run = status(newest);
  } else run = status(await api(io, target, `actions/runs/${runId}`));
  const jobs = (field(await api(io, target, `actions/runs/${runId}/jobs?filter=latest&per_page=100`), "jobs") ??
    []) as unknown[];
  const checkJob = jobs.find((job) => field(job, "name") === CHECK_JOB);
  return { run, check: checkJob === undefined ? undefined : status(checkJob), runId };
}

/** Reads CI until its Check job passes or fails, or the deadline passes (a skip: a later run carries the commit). */
export async function waitForCheck(io: Io, target: CiTarget, timing: Timing): Promise<Verdict> {
  const { value } = await poll(
    io,
    async () => checkVerdict(await readCi(io, target)),
    (v) => v.kind !== "wait",
    timing,
  );
  if (value.kind !== "wait") return value;
  return {
    kind: "fail",
    reason: `${value.reason} after ${Math.round(timing.deadlineMs / 60_000)} min; a later run carries it`,
  };
}

/** Dev's head commit, or undefined when it cannot be read as a commit SHA. */
async function devHead(io: Io, target: CiTarget): Promise<string | undefined> {
  try {
    const response = await io.fetch(`https://api.github.com/repos/${target.repository}/commits/dev`, {
      headers: { authorization: `Bearer ${target.token}`, accept: "application/vnd.github.sha" },
    });
    const head = response.ok ? (await response.text()).trim() : "";
    return /^[0-9a-f]{40}$/.test(head) ? head : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A passed candidate that is no longer dev's head steps aside only when the head's own Check has already passed:
 * production's group keeps one waiting job and the last to arrive wins, so an older commit's run arriving late would
 * replace the newest one's, and the head's own run deploys this commit with it. It never waits on a head whose Check
 * is pending (#3533): under a busy dev each green commit deferred to the next and production starved for 90 minutes.
 * A pending, failed or cancelled head Check, or a dev head or Check that cannot be read, lets the candidate go ahead;
 * the forward-only gate under the production lock still lets a newer green head replace it.
 */
export async function headVerdict(io: Io, target: CiTarget, passed: Verdict): Promise<Verdict> {
  if (passed.kind !== "pass") return passed;
  const head = await devHead(io, target);
  if (head === undefined || head === target.sha) return passed;
  const headCheck = await readCi(io, { ...target, runId: "", sha: head }).then(checkVerdict, () => undefined);
  if (headCheck?.kind !== "pass") return passed;
  return {
    kind: "fail",
    reason: `CI's Check passed, but dev's head is now ${head} and its Check passed too; its own run deploys this commit with it`,
  };
}

async function waitCheck(): Promise<void> {
  const target = {
    repository: env("GITHUB_REPOSITORY"),
    token: env("GITHUB_TOKEN"),
    runId: env("RUN_ID"),
    sha: env("HEAD_SHA"),
  };
  // Check's p95 is under 8 min and its timeout 16 min; the rest is a runner's queue. Past this, a later run carries it.
  const verdict = await headVerdict(
    realIo,
    target,
    await waitForCheck(realIo, target, { deadlineMs: 30 * 60_000, intervalMs: 60_000 }),
  );
  output({ passed: verdict.kind === "pass" });
  summary(
    [
      ["Commit", target.sha],
      ["Verdict", verdict.kind],
      ["Reason", verdict.reason],
    ],
    "CI's Check on this commit",
  );
  console.log(verdict.kind === "pass" ? verdict.reason : `::notice title=Deploy web check::${verdict.reason}`);
}

if (import.meta.main) await waitCheck();
