#!/usr/bin/env bun
/**
 * What one Deploy web run (deploy-web.yml) deploys.
 *
 * `bun deploy-web-gate.ts` (the gate job, and again in the production job under the production lock) decides what the
 * run deploys: staging, production, or nothing. Every dev push and every labelled pull request deploys staging. A CI
 * run on a dev push (workflow_run, when it starts and when it completes) and a manual production run are production
 * candidates; a CI run deploys no staging, so production never waits behind other commits' staging deploys (#3296). Production never moves backwards: /build.json names the commit production serves (its sha, emitted by
 * apps/web/vite.config.ts), and a commit that does not descend from it is skipped, so CI runs that start or finish out
 * of order never roll production back. A candidate deploys only when a web input changed since the commit production
 * serves, so a web change ships with the next commit that passes.
 *
 * `bun deploy-web-gate.ts fresh` (the staging job, under its lock) skips a dev commit older than what staging serves.
 *
 * The check job's wait for CI's Check lives in deploy-web-check.ts.
 *
 * The smoke check's rollback lives in deploy-web-rollback.ts.
 *
 * "Not yet" and "would move back" are skips, not failures: the job succeeds with the reason in its summary and the
 * deploy jobs are skipped, so a commit that is not ready never shows as a red run. A failed deploy, probe or readback
 * stays red, and so does a manual run started on another branch.
 *
 * Env: EVENT (push, workflow_run, workflow_dispatch or pull_request), REF, HEAD_SHA, PRODUCTION and SMOKE_FAIL (the
 * manual inputs), GITHUB_OUTPUT and GITHUB_STEP_SUMMARY.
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

/**
 * staging: this run deploys staging (a dev push, a labelled pull request, a manual run). production: a production
 * candidate, which deploys once CI's Check job passed on head (the check job), never waiting for staging (#3296).
 */
export type Decision =
  | { readonly kind: "deploy"; readonly staging: boolean; readonly production: boolean; readonly reason: string }
  | { readonly kind: "skip"; readonly reason: string }
  | { readonly kind: "refuse"; readonly reason: string };

/** Whether head may replace what production serves: forward only, and only with a web change. */
function forward(facts: Facts): Decision {
  const { head, live } = facts;
  if (live === null)
    return { kind: "deploy", staging: false, production: true, reason: `production names no commit; ${head} is next` };
  if (live === head) return { kind: "skip", reason: `production already serves ${head}` };
  if (!facts.liveIsAncestor)
    return {
      kind: "skip",
      reason: `production serves ${live}, which ${head} does not descend from: production never moves backwards`,
    };
  if (!facts.webChanged) return { kind: "skip", reason: `no web input changed between ${live} and ${head}` };
  return {
    kind: "deploy",
    staging: false,
    production: true,
    reason: `${head} changes the web build and descends from ${live}`,
  };
}

/** A manual production run also deploys staging, beside production. */
const withStaging = (decision: Decision): Decision =>
  decision.kind === "deploy" ? { ...decision, staging: true } : decision;

export function decide(facts: Facts): Decision {
  switch (facts.event) {
    case "pull_request":
      return {
        kind: "deploy",
        staging: true,
        production: false,
        reason: "a labelled pull request deploys staging only",
      };
    case "push":
      return { kind: "deploy", staging: true, production: false, reason: "every dev push deploys staging" };
    case "workflow_dispatch":
      if (facts.ref !== "refs/heads/dev")
        return {
          kind: "refuse",
          reason: `a manual run deploys dev; this one was started on ${facts.ref}. A pull request labelled deploy-staging puts a branch on staging.`,
        };
      if (facts.smokeFail)
        return {
          kind: "deploy",
          staging: true,
          production: false,
          reason: "a manual run whose staging smoke check fails on purpose",
        };
      if (!facts.production)
        return { kind: "deploy", staging: true, production: false, reason: "a manual run for staging only" };
      return withStaging(forward(facts));
    case "workflow_run":
      return forward(facts);
  }
}

/**
 * Whether a staging deploy of head goes ahead under the staging lock: a dev run never puts a commit on staging that is
 * older than what staging serves (runs reach the lock out of order). A labelled pull request always does.
 */
export function stagingFresh(event: Event, head: string, live: string | null, headIsOlder: boolean): boolean {
  return event === "pull_request" || live === null || live === head || !headIsOlder;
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

export const field = (value: unknown, key: string): unknown => Reflect.get(Object(value), key);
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
export const summary = (rows: readonly (readonly [string, string])[], title: string): void =>
  appendFileSync(
    env("GITHUB_STEP_SUMMARY") || "/dev/null",
    [`## ${title}`, "", "| Field | Value |", "| --- | --- |", ...rows.map(([k, v]) => `| ${k} | ${v} |`), "", ""].join(
      "\n",
    ),
  );

async function fresh(): Promise<void> {
  const event = parseEvent(env("EVENT"));
  const head = env("HEAD_SHA");
  const live = event === "pull_request" ? null : await liveCommit(realIo, env("ORIGIN"));
  // Staging may serve a labelled pull request's merge commit, which dev's history does not hold: a dev commit replaces it.
  const known = live !== null && (await Bun.$`git cat-file -e ${live}^{commit}`.nothrow().quiet()).exitCode === 0;
  const older = known && live !== head && (await isAncestor(head, live));
  const deploy = stagingFresh(event, head, live, older);
  output({ deploy });
  if (!deploy) console.log(`::notice title=Deploy web staging::staging already serves ${live}, newer than ${head}`);
}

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
  const toStaging = decision.kind === "deploy" && decision.staging;
  const toProduction = decision.kind === "deploy" && decision.production;
  output({ staging: toStaging, production: toProduction, sha: head, live: live ?? "" });
  const targets = [toStaging ? "staging" : "", toProduction ? "production once Check passes" : ""].filter(Boolean);
  const shown = decision.kind === "deploy" ? ` (${targets.join(", ")})` : "";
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

if (import.meta.main) {
  if (Bun.argv[2] === "fresh") await fresh();
  else await gate();
}
