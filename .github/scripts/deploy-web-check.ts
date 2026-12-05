#!/usr/bin/env bun
/**
 * The check job of Deploy web (deploy-web.yml): waits for CI's Check job on the candidate commit (typecheck, lint,
 * format, the unit tests and the web build) and outputs passed=true only when it succeeded (#3296). Production does not
 * wait for the e2e suites or the platform jobs (Desktop, macOS, Windows, Android, iOS); those run after the merge and a
 * red there is handled after the fact. #3103 (production served a commit no check had passed) stays covered: no Check,
 * no production. A Check that failed, or a CI run that ended before its Check passed, is a skip; the newest commit whose
 * Check passes wins. A passed commit that steps aside for dev's head first makes sure a production run for the head is
 * live, starting one on dev when none is (headVerdict).
 *
 * Env: HEAD_SHA, RUN_ID (the CI run of a workflow_run), GITHUB_REPOSITORY, GITHUB_TOKEN (actions: write, to start
 * that run), GITHUB_OUTPUT and GITHUB_STEP_SUMMARY.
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

async function call(io: Io, target: CiTarget, path: string, body?: unknown): Promise<Response> {
  const url = `https://api.github.com/repos/${target.repository}/${path}`;
  const response = await io.fetch(url, {
    headers: {
      authorization: `Bearer ${target.token}`,
      accept: "application/vnd.github+json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`deploy-web-check.ts: ${url} -> ${response.status} ${await response.text()}`);
  return response;
}

const api = async (io: Io, target: CiTarget, path: string): Promise<unknown> => (await call(io, target, path)).json();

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

/** The deploy-web.yml jobs that decide whether a run deploys production. */
const PRODUCTION_JOBS = ["CI's Check", "Production"];

/**
 * Whether a manual run deploys or deployed production. Its run conclusion cannot say: a staging-only run, or one whose
 * Check gave up, ends success with Production skipped. A finished run counts only when its Production job succeeded; a
 * running one counts until its Check or Production job ends any other way (the gate skips both for staging only).
 */
export function deploysProduction(run: { readonly status: string }, jobs: readonly unknown[]): boolean {
  const ended = (name: string) => {
    const job = jobs.find((candidate) => field(candidate, "name") === name);
    return job === undefined ? undefined : status(job);
  };
  if (run.status === "completed") {
    const production = ended("Production");
    return production?.status === "completed" && production.conclusion === "success";
  }
  return !PRODUCTION_JOBS.some((name) => {
    const job = ended(name);
    return job?.status === "completed" && job.conclusion !== "success";
  });
}

/**
 * Makes sure a production run for dev's head is live, and says how; undefined when none is and none could be started.
 * Only a manual run (workflow_dispatch) is known to be one: Actions files a CI-started run under dev's head at the time,
 * whatever commit it deploys, and a push run deploys staging only. CI's in_progress event may never come for the head
 * and its completed event waits for the whole CI run (#3533), so a run is started on dev unless one deploys or deployed
 * production (deploysProduction). It deploys dev's head at that moment, after that commit's own Check, forward only, so
 * a newer head is fine.
 */
async function headRun(io: Io, target: CiTarget, head: string): Promise<string | undefined> {
  try {
    const runs = await api(
      io,
      target,
      `actions/workflows/deploy-web.yml/runs?head_sha=${head}&event=workflow_dispatch&per_page=100`,
    );
    const candidates = (field(runs, "workflow_runs") ?? []) as unknown[];
    const deploying = await Promise.all(
      candidates.map(async (run) => {
        const jobs = await api(io, target, `actions/runs/${String(field(run, "id"))}/jobs?filter=latest&per_page=100`);
        return deploysProduction(status(run), (field(jobs, "jobs") ?? []) as unknown[]);
      }),
    );
    const live = candidates.find((_, index) => deploying[index]);
    if (live !== undefined) return `its run ${String(field(live, "id"))} deploys it`;
    await call(io, target, "actions/workflows/deploy-web.yml/dispatches", {
      ref: "dev",
      inputs: { production: "true" },
    });
    return "no run deployed it, so this one started one on dev";
  } catch (error) {
    console.log(`::warning title=Deploy web check::no production run for ${head} could be started: ${String(error)}`);
    return undefined;
  }
}

/**
 * A passed candidate that is no longer dev's head steps aside only when the head's own Check has already passed:
 * production's group keeps one waiting job and the last to arrive wins, so an older commit's run arriving late would
 * replace the newest one's, and the head's deploy carries this commit. It never waits on a head whose Check is pending
 * (#3533): under a busy dev each green commit deferred to the next and production starved for 90 minutes. Stepping
 * aside hands production to the head: a production run for it must be live (headRun), or this commit deploys after all.
 * A pending, failed or cancelled head Check, or a dev head or Check that cannot be read, lets the candidate go ahead;
 * the forward-only gate under the production lock still lets a newer green head replace it.
 */
export async function headVerdict(io: Io, target: CiTarget, passed: Verdict): Promise<Verdict> {
  if (passed.kind !== "pass") return passed;
  const head = await devHead(io, target);
  if (head === undefined || head === target.sha) return passed;
  const headCheck = await readCi(io, { ...target, runId: "", sha: head }).then(checkVerdict, () => undefined);
  if (headCheck?.kind !== "pass") return passed;
  const handoff = await headRun(io, target, head);
  if (handoff === undefined) return passed;
  return {
    kind: "fail",
    reason: `CI's Check passed, but dev's head is now ${head} and its Check passed too; ${handoff}, with this commit`,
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
