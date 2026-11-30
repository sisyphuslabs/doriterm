#!/usr/bin/env bun
/**
 * Decides what one Deploy web run deploys (deploy-web.yml's gate job): staging, production, or nothing.
 *
 * Production deploys only a dev commit whose whole CI run is green. A CI run on dev that completed with success starts
 * deploy-web.yml through workflow_run (the job's `if` admits nothing else: a failed or cancelled run is not green), and a
 * manual production run deploys nothing unless CI has a successful push run for the commit it would deploy. Production
 * never moves backwards: what it serves names its commit (/build.json's sha, emitted by apps/web/vite.config.ts), and a
 * commit that does not descend from it is never deployed there. Dev CI runs can finish out of order (a slow macOS job on an older
 * commit), so an older green run that arrives after a newer one went live is skipped, not deployed over it.
 *
 * A green CI run deploys only when a web input changed between the commit production serves and the one CI passed, so a
 * web change whose own CI was red still ships with the next green commit after it. A production that names no commit
 * (the build before /build.json existed, or a host that does not answer) gets the green commit.
 *
 * "Not green yet" and "would move production back" are skips, not failures: the gate job succeeds with the reason in
 * its summary and the deploy jobs are skipped, so a commit still waiting for CI never shows as a red run (a red run
 * pages as CI_RED). Only a misuse (a manual run started on another branch) fails here; a failed deploy, probe or
 * readback still fails its own job.
 *
 * Env: EVENT (workflow_run, workflow_dispatch or pull_request), REF, HEAD_SHA, PRODUCTION (the manual input),
 * GITHUB_REPOSITORY and GITHUB_TOKEN (to read CI runs), GITHUB_OUTPUT and GITHUB_STEP_SUMMARY.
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

const LIVE = "https://app.doriterm.com/build.json";

export type Event = "workflow_run" | "workflow_dispatch" | "pull_request";

export interface Facts {
  readonly event: Event;
  readonly ref: string;
  /** The manual run's production input. */
  readonly production: boolean;
  readonly head: string;
  /** The commit production serves, or null when it names none. */
  readonly live: string | null;
  /** CI has a successful push run for head. */
  readonly ciGreen: boolean;
  /** live is head or one of its ancestors. */
  readonly liveIsAncestor: boolean;
  /** A web input differs between live and head. */
  readonly webChanged: boolean;
}

export type Decision =
  | { readonly kind: "deploy"; readonly production: boolean; readonly reason: string }
  | { readonly kind: "skip"; readonly reason: string }
  | { readonly kind: "refuse"; readonly reason: string };

export function decide(facts: Facts): Decision {
  const { event, head, live } = facts;
  switch (event) {
    case "pull_request":
      return { kind: "deploy", production: false, reason: "a labelled pull request deploys staging only" };
    case "workflow_dispatch":
      if (facts.ref !== "refs/heads/dev")
        return {
          kind: "refuse",
          reason: `a manual run deploys dev; this one was started on ${facts.ref}. A pull request labelled deploy-staging puts a branch on staging.`,
        };
      if (!facts.production) return { kind: "deploy", production: false, reason: "a manual run for staging only" };
      if (!facts.ciGreen)
        return {
          kind: "skip",
          reason: `dev CI not green for ${head}: production deploys only a commit whose whole CI run is green`,
        };
      if (live !== null && !facts.liveIsAncestor)
        return {
          kind: "skip",
          reason: `production serves ${live}, which ${head} does not descend from: production never moves backwards`,
        };
      return { kind: "deploy", production: true, reason: `a manual production run for ${head}, green in CI` };
    case "workflow_run":
      if (live === null)
        return { kind: "deploy", production: true, reason: `production names no commit; ${head} is green in CI` };
      if (live === head) return { kind: "skip", reason: `production already serves ${head}` };
      if (!facts.liveIsAncestor)
        return {
          kind: "skip",
          reason: `production serves ${live}, which ${head} does not descend from: a newer commit is already live`,
        };
      if (!facts.webChanged) return { kind: "skip", reason: `no web input changed between ${live} and ${head}` };
      return { kind: "deploy", production: true, reason: `${head} is green in CI and changes the web build` };
  }
}

const parseEvent = (value: string): Event => {
  switch (value) {
    case "workflow_run":
    case "workflow_dispatch":
    case "pull_request":
      return value;
    default:
      throw new Error(`deploy-web-gate.ts: unexpected EVENT ${JSON.stringify(value)}`);
  }
};

/** The commit /build.json names, or null when production answers with none (a build from before it, or an error). */
async function liveCommit(): Promise<string | null> {
  const response = await fetch(LIVE, { cache: "no-store", headers: { "cache-control": "no-cache" } }).catch(
    (error: unknown) => {
      console.log(`::warning title=Deploy web gate::${LIVE} did not answer: ${String(error)}`);
      return undefined;
    },
  );
  if (response === undefined) return null;
  const body = await response.text();
  if (response.status !== 200 || !(response.headers.get("content-type") ?? "").includes("json")) {
    console.log(`::warning title=Deploy web gate::${LIVE} -> ${response.status}: production names no commit`);
    return null;
  }
  const sha: unknown = Reflect.get(Object(JSON.parse(body)), "sha");
  return typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

/** Whether CI (ci.yml) has a successful run of a push for this commit; a re-run that passed counts. */
async function ciGreen(repository: string, sha: string, token: string): Promise<boolean> {
  const url = `https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&status=success&per_page=1`;
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`deploy-web-gate.ts: ${url} -> ${response.status} ${await response.text()}`);
  return Number(Reflect.get(Object(await response.json()), "total_count")) > 0;
}

async function isAncestor(ancestor: string, head: string): Promise<boolean> {
  const { exitCode, stderr } = await Bun.$`git merge-base --is-ancestor ${ancestor} ${head}`.nothrow().quiet();
  if (exitCode > 1) throw new Error(`deploy-web-gate.ts: git merge-base ${ancestor} ${head}: ${stderr.toString()}`);
  return exitCode === 0;
}

async function webChanged(from: string, to: string): Promise<boolean> {
  return (await Bun.$`git diff --name-only ${from} ${to} -- ${WEB_INPUTS}`.text()).trim() !== "";
}

const env = (name: string): string => process.env[name] ?? "";

if (import.meta.main) {
  const event = parseEvent(env("EVENT"));
  const head = env("HEAD_SHA");
  const production = env("PRODUCTION") === "true";
  const live = event === "pull_request" ? null : await liveCommit();
  const known = live !== null && live !== head;
  const facts: Facts = {
    event,
    ref: env("REF"),
    production,
    head,
    live,
    // workflow_run: the job's `if` admits only a CI run of a dev push that completed with success.
    ciGreen:
      event === "workflow_run" ||
      (event === "workflow_dispatch" &&
        production &&
        (await ciGreen(env("GITHUB_REPOSITORY"), head, env("GITHUB_TOKEN")))),
    liveIsAncestor: known ? await isAncestor(live, head) : true,
    webChanged: known ? await webChanged(live, head) : true,
  };
  const decision = decide(facts);
  const staging = decision.kind === "deploy";
  const toProduction = decision.kind === "deploy" && decision.production;
  appendFileSync(env("GITHUB_OUTPUT") || "/dev/null", `staging=${staging}\nproduction=${toProduction}\nsha=${head}\n`);
  appendFileSync(
    env("GITHUB_STEP_SUMMARY") || "/dev/null",
    [
      "## Deploy web gate",
      "",
      "| Field | Value |",
      "| --- | --- |",
      `| Event | ${event} |`,
      `| Commit | ${head} |`,
      `| Production serves | ${live ?? "no commit named"} |`,
      `| Decision | ${decision.kind}${decision.kind === "deploy" ? (toProduction ? " (staging, production)" : " (staging)") : ""} |`,
      `| Reason | ${decision.reason} |`,
      "",
    ].join("\n"),
  );
  switch (decision.kind) {
    case "deploy":
      console.log(`deploy ${toProduction ? "staging and production" : "staging"}: ${decision.reason}`);
      break;
    case "skip":
      console.log(`::notice title=Deploy web gate::nothing to deploy: ${decision.reason}`);
      break;
    case "refuse":
      console.log(`::error title=Deploy web gate::${decision.reason}`);
      process.exit(1);
  }
}
