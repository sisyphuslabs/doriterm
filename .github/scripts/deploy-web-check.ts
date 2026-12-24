#!/usr/bin/env bun
/**
 * The check job of Deploy web (deploy-web.yml): waits for two of CI's jobs on the candidate commit, Check (typecheck,
 * lint, format, the unit tests and the web build) and Web e2e, and outputs passed=true only when both succeeded (#3296,
 * #5173). Production does not wait for the relay e2e or the platform jobs (Desktop, macOS, Windows, Android, iOS); those
 * run after the merge and a red there is handled after the fact. #3103 (production served a commit no check had passed)
 * stays covered. A job that failed, or a CI run that ended before both passed, is a skip: the next push whose jobs pass
 * carries the commit. So is a skipped Web e2e, which CI leaves out for a commit that is no longer dev's newest.
 *
 * Env: HEAD_SHA, GITHUB_REPOSITORY, GITHUB_TOKEN (actions: read), GITHUB_OUTPUT and GITHUB_STEP_SUMMARY.
 */
import { env, field, type Io, output, poll, realIo, summary, type Timing } from "./deploy-web-gate.ts";

/** The CI jobs production waits for: their names on a dev push. */
export const REQUIRED_JOBS = ["Check", "Web e2e"] as const;

interface Progress {
  readonly status: string;
  readonly conclusion: string | null;
}

/** A CI run and the required jobs it has so far, by name, as the Actions API reports them. */
export interface CiState {
  readonly run: Progress | undefined;
  readonly jobs: Readonly<Partial<Record<string, Progress>>>;
}

export type Verdict = { readonly kind: "pass" | "fail" | "wait"; readonly reason: string };

export function checkVerdict({ run, jobs }: CiState): Verdict {
  const open: string[] = [];
  for (const name of REQUIRED_JOBS) {
    const job = jobs[name];
    if (job?.status !== "completed") open.push(`${name} is ${job?.status ?? "not started"}`);
    else if (job.conclusion !== "success")
      return { kind: "fail", reason: `CI's ${name} job ended ${job.conclusion ?? "without a conclusion"}` };
  }
  if (open.length === 0) return { kind: "pass", reason: `CI's jobs passed: ${REQUIRED_JOBS.join(", ")}` };
  if (run === undefined) return { kind: "wait", reason: "CI has no run for this commit yet" };
  if (run.status === "completed")
    return {
      kind: "fail",
      reason: `CI's run ended ${run.conclusion ?? "without a conclusion"} while ${open.join(", ")}`,
    };
  return { kind: "wait", reason: `CI's ${open.join(", ")}` };
}

export interface CiTarget {
  readonly repository: string;
  readonly token: string;
  readonly sha: string;
}

export async function api(io: Io, target: Pick<CiTarget, "repository" | "token">, path: string): Promise<unknown> {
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

/** One read of CI's newest run for the dev push of the target's commit, and of that run's jobs (their latest attempt). */
export async function readCi(io: Io, target: CiTarget): Promise<CiState> {
  const runs = await api(io, target, `actions/workflows/ci.yml/runs?head_sha=${target.sha}&event=push&per_page=1`);
  const newest: unknown = (field(runs, "workflow_runs") as unknown[] | undefined)?.[0];
  if (newest === undefined) return { run: undefined, jobs: {} };
  const path = `actions/runs/${String(field(newest, "id"))}/jobs?filter=latest&per_page=100`;
  const jobs = (field(await api(io, target, path), "jobs") ?? []) as unknown[];
  return { run: status(newest), jobs: Object.fromEntries(jobs.map((job) => [field(job, "name"), status(job)])) };
}

/** Reads CI until the required jobs passed or one did not, or the deadline passes (a skip: a later run carries the commit). */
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

/** What a person does about a commit whose jobs did not pass: a job that is run again to green starts no deploy. */
export const nextStep = (verdict: Verdict): string =>
  verdict.kind === "pass"
    ? "Production follows once staging passed"
    : `Production did not move. Start Deploy web on dev by hand once CI's ${REQUIRED_JOBS.join(" and ")} are green; else the next dev push carries this commit`;

async function waitCheck(): Promise<void> {
  const target = {
    repository: env("GITHUB_REPOSITORY"),
    token: env("GITHUB_TOKEN"),
    sha: env("HEAD_SHA"),
  };
  // Web e2e ends about 13 min after the push; the rest is a slow shard or a runner's queue. Past this, a later run
  // carries it.
  const verdict = await waitForCheck(realIo, target, { deadlineMs: 30 * 60_000, intervalMs: 30_000 });
  output({ passed: verdict.kind === "pass" });
  summary(
    [
      ["Commit", target.sha],
      ["Verdict", verdict.kind],
      ["Reason", verdict.reason],
      ["Next", nextStep(verdict)],
    ],
    "CI's jobs on this commit",
  );
  console.log(
    verdict.kind === "pass"
      ? verdict.reason
      : `::warning title=Deploy web check::${verdict.reason}. ${nextStep(verdict)}.`,
  );
}

if (import.meta.main) await waitCheck();
