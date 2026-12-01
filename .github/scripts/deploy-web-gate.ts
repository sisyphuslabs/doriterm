#!/usr/bin/env bun
/**
 * The decisions and checks of one Deploy web run (deploy-web.yml).
 *
 * `bun deploy-web-gate.ts` (the gate job, and again in the production job under the production lock) decides what the
 * run deploys: staging, production, or nothing. Every dev push and every labelled pull request deploys staging. A CI
 * run on a dev push (workflow_run, when it starts and when it completes) and a manual production run are production
 * candidates. Production never moves backwards: /build.json names the commit production serves (its sha, emitted by
 * apps/web/vite.config.ts), and a commit that does not descend from it is skipped, so CI runs that start or finish out
 * of order never roll production back. A candidate deploys only when a web input changed since the commit production
 * serves, so a web change ships with the next commit that passes.
 *
 * `bun deploy-web-gate.ts check` (the check job) waits for CI's Check job on the candidate commit: typecheck, lint,
 * format, the unit tests and the web build (#3296). Production does not wait for the e2e suites or the platform jobs
 * (Desktop, macOS, Windows, Android, iOS); those run after the merge and a red there is handled after the fact. #3103
 * (production served a commit no check had passed) stays covered: no Check, no production. A Check that failed, or a
 * CI run that ended before its Check passed, is a skip; the newest commit whose Check passes wins.
 *
 * The smoke check's rollback lives in deploy-web-rollback.ts.
 *
 * "Not yet" and "would move back" are skips, not failures: the job succeeds with the reason in its summary and the
 * deploy jobs are skipped, so a commit that is not ready never shows as a red run. A failed deploy, probe or readback
 * stays red, and so does a manual run started on another branch.
 *
 * Env: EVENT (push, workflow_run, workflow_dispatch or pull_request), REF, HEAD_SHA, PRODUCTION and SMOKE_FAIL (the
 * manual inputs), RUN_ID (the CI run of a workflow_run), GITHUB_REPOSITORY, GITHUB_TOKEN,
 * GITHUB_OUTPUT and GITHUB_STEP_SUMMARY.
 */
import { appendFileSync } from "node:fs";

/** What the web build reads: a change under any of these is a change production must get. */
export const WEB_INPUTS = [
  "apps/web",
  "packages",
  "package.json",
  "bun.lock",
  ".github/scripts/probe-web.ts",
  ".github/scripts/deploy-web-gate.ts",
  ".github/workflows/deploy-web.yml",
] as const;

const PRODUCTION_ORIGIN = "https://app.doriterm.com";
/** The CI job production waits for: its name on a dev push. */
export const CHECK_JOB = "Check";

export type Event = "push" | "workflow_run" | "workflow_dispatch" | "pull_request";

export interface Facts {
  readonly event: Event;
  readonly ref: string;
  /** The manual run's production input. */
  readonly production: boolean;
  /** The manual run's smoke_fail input: staging's smoke check fails on purpose, so production is never touched. */
  readonly smokeFail: boolean;
  readonly head: string;
  /** The commit production serves, or null when it names none. */
  readonly live: string | null;
  /** live is head or one of its ancestors. */
  readonly liveIsAncestor: boolean;
  /** A web input differs between live and head. */
  readonly webChanged: boolean;
}

/** production: a production candidate, which deploys once CI's Check job passed on head (the check job). */
export type Decision =
  | { readonly kind: "deploy"; readonly production: boolean; readonly reason: string }
  | { readonly kind: "skip"; readonly reason: string }
  | { readonly kind: "refuse"; readonly reason: string };

/** Whether head may replace what production serves: forward only, and only with a web change. */
function forward(facts: Facts): Decision {
  const { head, live } = facts;
  if (live === null) return { kind: "deploy", production: true, reason: `production names no commit; ${head} is next` };
  if (live === head) return { kind: "skip", reason: `production already serves ${head}` };
  if (!facts.liveIsAncestor)
    return {
      kind: "skip",
      reason: `production serves ${live}, which ${head} does not descend from: production never moves backwards`,
    };
  if (!facts.webChanged) return { kind: "skip", reason: `no web input changed between ${live} and ${head}` };
  return { kind: "deploy", production: true, reason: `${head} changes the web build and descends from ${live}` };
}

export function decide(facts: Facts): Decision {
  switch (facts.event) {
    case "pull_request":
      return { kind: "deploy", production: false, reason: "a labelled pull request deploys staging only" };
    case "push":
      return { kind: "deploy", production: false, reason: "every dev push deploys staging" };
    case "workflow_dispatch":
      if (facts.ref !== "refs/heads/dev")
        return {
          kind: "refuse",
          reason: `a manual run deploys dev; this one was started on ${facts.ref}. A pull request labelled deploy-staging puts a branch on staging.`,
        };
      if (facts.smokeFail)
        return { kind: "deploy", production: false, reason: "a manual run whose staging smoke check fails on purpose" };
      if (!facts.production) return { kind: "deploy", production: false, reason: "a manual run for staging only" };
      return forward(facts);
    case "workflow_run":
      return forward(facts);
  }
}

const parseEvent = (value: string): Event => {
  switch (value) {
    case "push":
    case "workflow_run":
    case "workflow_dispatch":
    case "pull_request":
      return value;
    default:
      throw new Error(`deploy-web-gate.ts: unexpected EVENT ${JSON.stringify(value)}`);
  }
};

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

/** The outside world the checks touch, so tests drive them with a virtual clock and canned responses. */
export interface Io {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
}

export const realIo: Io = {
  now: () => Date.now(),
  sleep: (ms) => Bun.sleep(ms),
  fetch: (url, init) => fetch(url, init),
};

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
  if (!response.ok) throw new Error(`deploy-web-gate.ts: ${url} -> ${response.status} ${await response.text()}`);
  return response.json();
}

export const field = (value: unknown, key: string): unknown => Reflect.get(Object(value), key);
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

export interface Timing {
  readonly deadlineMs: number;
  readonly intervalMs: number;
}

/** Reads until a value settles or the next read would pass the deadline; the last value either way. */
export async function poll<T>(
  io: Io,
  read: () => Promise<T>,
  settled: (value: T) => boolean,
  { deadlineMs, intervalMs }: Timing,
): Promise<{ readonly value: T; readonly settled: boolean }> {
  const end = io.now() + deadlineMs;
  const next = async (): Promise<{ value: T; settled: boolean }> => {
    const value = await read();
    if (settled(value)) return { value, settled: true };
    if (io.now() + intervalMs > end) return { value, settled: false };
    await io.sleep(intervalMs);
    return next();
  };
  return next();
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

/** The commit an origin's /build.json names, or null when it names none (a build from before it, or an error). */
export async function liveCommit(io: Io, origin: string): Promise<string | null> {
  const url = `${origin}/build.json`;
  const response = await io
    .fetch(url, { cache: "no-store", headers: { "cache-control": "no-cache" } })
    .catch((error: unknown) => {
      console.log(`::warning title=Deploy web gate::${url} did not answer: ${String(error)}`);
      return undefined;
    });
  if (response === undefined) return null;
  const body = await response.text();
  if (response.status !== 200 || !(response.headers.get("content-type") ?? "").includes("json")) {
    console.log(`::warning title=Deploy web gate::${url} -> ${response.status}: it names no commit`);
    return null;
  }
  const sha = field(JSON.parse(body), "sha");
  return typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

async function isAncestor(ancestor: string, head: string): Promise<boolean> {
  const { exitCode, stderr } = await Bun.$`git merge-base --is-ancestor ${ancestor} ${head}`.nothrow().quiet();
  if (exitCode > 1) throw new Error(`deploy-web-gate.ts: git merge-base ${ancestor} ${head}: ${stderr.toString()}`);
  return exitCode === 0;
}

async function webChanged(from: string, to: string): Promise<boolean> {
  return (await Bun.$`git diff --name-only ${from} ${to} -- ${WEB_INPUTS}`.text()).trim() !== "";
}

export const env = (name: string): string => process.env[name] ?? "";
export const output = (values: Record<string, string | boolean>): void =>
  appendFileSync(
    env("GITHUB_OUTPUT") || "/dev/null",
    Object.entries(values)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
const summary = (rows: readonly (readonly [string, string])[], title: string): void =>
  appendFileSync(
    env("GITHUB_STEP_SUMMARY") || "/dev/null",
    [`## ${title}`, "", "| Field | Value |", "| --- | --- |", ...rows.map(([k, v]) => `| ${k} | ${v} |`), "", ""].join(
      "\n",
    ),
  );

async function gate(): Promise<void> {
  const event = parseEvent(env("EVENT"));
  const head = env("HEAD_SHA");
  const candidate = event === "workflow_run" || (event === "workflow_dispatch" && env("PRODUCTION") === "true");
  const live = candidate ? await liveCommit(realIo, PRODUCTION_ORIGIN) : null;
  const known = live !== null && live !== head;
  const decision = decide({
    event,
    ref: env("REF"),
    production: env("PRODUCTION") === "true",
    smokeFail: env("SMOKE_FAIL") === "true",
    head,
    live,
    liveIsAncestor: known ? await isAncestor(live, head) : true,
    webChanged: known ? await webChanged(live, head) : true,
  });
  const toProduction = decision.kind === "deploy" && decision.production;
  output({ staging: decision.kind === "deploy", production: toProduction, sha: head, live: live ?? "" });
  const shown =
    decision.kind === "deploy" ? (toProduction ? " (staging, production once Check passes)" : " (staging)") : "";
  summary(
    [
      ["Event", event],
      ["Commit", head],
      ["Production serves", live ?? (candidate ? "no commit named" : "not read")],
      ["Decision", `${decision.kind}${shown}`],
      ["Reason", decision.reason],
    ],
    "Deploy web gate",
  );
  if (decision.kind === "refuse") {
    console.log(`::error title=Deploy web gate::${decision.reason}`);
    process.exit(1);
  }
  console.log(
    decision.kind === "deploy" ? `deploy: ${decision.reason}` : `::notice title=Deploy web gate::${decision.reason}`,
  );
}

async function waitCheck(): Promise<void> {
  const target = {
    repository: env("GITHUB_REPOSITORY"),
    token: env("GITHUB_TOKEN"),
    runId: env("RUN_ID"),
    sha: env("HEAD_SHA"),
  };
  // Check's p95 is under 8 min and its timeout 16 min; the rest is a runner's queue. Past this, a later run carries it.
  const verdict = await waitForCheck(realIo, target, { deadlineMs: 30 * 60_000, intervalMs: 60_000 });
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

if (import.meta.main) {
  const modes: Record<string, () => Promise<void>> = { gate, check: waitCheck };
  const mode = modes[Bun.argv[2] ?? "gate"];
  if (mode === undefined) throw new Error(`deploy-web-gate.ts: unknown mode ${Bun.argv[2]}`);
  await mode();
}
