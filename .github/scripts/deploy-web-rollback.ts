#!/usr/bin/env bun
/**
 * The smoke check's rollback in Deploy web (deploy-web.yml). Before a deploy, `bun deploy-web-rollback.ts before`
 * asks wrangler for the Worker version that is live and the commit its /build.json names. When the smoke check after the deploy
 * fails, the workflow redeploys that version (wrangler rollback), and `bun deploy-web-rollback.ts rolled-back` waits
 * for every origin in ORIGINS to name the previous commit again and opens an issue either way; it fails when the previous build is
 * not live again, so the run says so. `bun deploy-web-rollback.ts missed` opens an issue when staging failed without a deploy,
 * was cancelled or was skipped, so production did not get the commit either (#5147), unless a newer dev commit carries it;
 * `bun deploy-web-rollback.ts past-staging` opens one when a manual run took a build to production past staging.
 *
 * Env: ORIGIN (before), ORIGINS (rolled-back), the job's deploy-wrangler.ts allow-list (for `wrangler deployments status --json`), STAGE, HEAD_SHA, PREVIOUS_SHA, ROLLBACK_OUTCOME,
 * SMOKE_FAIL, GATE, BUILD and STAGING (the results of those jobs, for missed), ACTOR (for past-staging), GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_SERVER_URL, GITHUB_RUN_ID and GITHUB_OUTPUT.
 */
import { env, field, type Io, liveCommit, output, poll, realIo, type Timing } from "./deploy-web-gate.ts";
import { api } from "./deploy-web-check.ts";
import { deployWrangler, ROOT, spawnWrangler } from "./deploy-wrangler.ts";

/** Reads origin's /build.json until it names sha or the deadline passes. */
export async function awaitLive(io: Io, origin: string, sha: string, timing: Timing): Promise<boolean> {
  return (
    await poll(
      io,
      () => liveCommit(io, origin),
      (live) => live === sha,
      timing,
    )
  ).settled;
}

/** The version `wrangler deployments status --json` names as taking all (else most) of the traffic. */
export function activeVersion(status: unknown): string {
  const versions = (field(status, "versions") ?? []) as unknown[];
  const top = versions.toSorted((a, b) => Number(field(b, "percentage")) - Number(field(a, "percentage")))[0];
  return top === undefined ? "" : String(field(top, "version_id"));
}

export interface Rollback {
  readonly stage: string;
  /** Every host the smoke check probes; a rollback counts only when each names the previous commit again. */
  readonly origins: readonly string[];
  readonly head: string;
  /** The commit served before the deploy, or "" when the origin named none. */
  readonly previous: string;
  readonly rollbackOutcome: string;
  readonly runUrl: string;
  readonly forced: boolean;
}

/** The issue a failed smoke check opens: what failed, and whether the previous build is live again. */
export function rollbackIssue(rollback: Rollback, restored: boolean): { title: string; body: string } {
  const { stage, head, previous, runUrl } = rollback;
  const origins = rollback.origins.join(" and ");
  const state = restored
    ? `The previous build (${previous}) is live again on ${origins}.`
    : rollback.rollbackOutcome !== "success"
      ? `No rollback took effect (${rollback.rollbackOutcome || "no previous version was recorded"}): ${origins} may still serve ${head}. Redeploy a known good commit by hand.`
      : previous === ""
        ? `The rollback ran, but no previous commit was recorded, so nothing proves ${origins} serve the previous build. Check them by hand.`
        : `The rollback ran, but ${origins} did not all name ${previous} within the wait.`;
  return {
    title: `Deploy web: ${stage} smoke check failed for ${head.slice(0, 12)}${rollback.forced ? " (forced by a manual run)" : ""}, ${restored ? "rolled back" : "rollback NOT confirmed"}`,
    body: [
      `The smoke check after deploying ${head} to ${stage} failed, and the Worker version that was live before was redeployed.`,
      "",
      `- Run: ${runUrl}`,
      `- ${state}`,
      ...(stage === "staging" ? [`- Production does not get ${head}: it takes only a build that passed staging.`] : []),
      "",
      "Fix forward with a new commit, or revert the change; the next commit whose CI jobs pass deploys again.",
    ].join("\n"),
  };
}

export async function openIssue(io: Io, repository: string, token: string, issue: { title: string; body: string }) {
  const response = await io.fetch(`https://api.github.com/repos/${repository}/issues`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    body: JSON.stringify(issue),
  });
  if (!response.ok)
    throw new Error(`deploy-web-gate.ts: opening an issue -> ${response.status} ${await response.text()}`);
  return String(field(await response.json(), "html_url"));
}

export interface Missed {
  readonly head: string;
  /** Dev's newest commit, or undefined when it could not be read. */
  readonly newest: string | undefined;
  readonly gate: string;
  readonly build: string;
  readonly staging: string;
  readonly runUrl: string;
}

/**
 * The issue for a commit that never got onto staging, so not into production either; undefined when a newer dev commit
 * replaced it before anything failed, since that commit's own run carries it and reports for itself.
 */
export function missedIssue(missed: Missed): { title: string; body: string } | undefined {
  const { head, newest, runUrl } = missed;
  const jobs = [
    ["Gate", missed.gate],
    ["Build", missed.build],
    ["Staging", missed.staging],
  ] as const;
  const failed = jobs.some(([, result]) => result === "failure");
  if (!failed && newest !== undefined && newest !== head) return undefined;
  return {
    title: `Deploy web: ${head.slice(0, 12)} did not get onto staging, so production does not get it either`,
    body: [
      `Production takes only a build that passed staging, and ${head} never got there. Both keep what they serve now.`,
      "",
      `- Run: ${runUrl}`,
      `- ${jobs.map(([name, result]) => `${name}: ${result}`).join(", ")}`,
      "",
      "The next dev push carries this commit. To do it now, start Deploy web on dev by hand.",
    ].join("\n"),
  };
}

/** A production deploy past staging. */
export interface PastStaging {
  readonly head: string;
  /** Who started the run. */
  readonly actor: string;
  /** The rollback step's outcome: "skipped" when the smoke check passed and nothing was rolled back. */
  readonly rollbackOutcome: string;
  readonly runUrl: string;
}

/** The issue such a deploy leaves behind: who asked, for what, and what became of it. */
export function pastStagingIssue({ head, actor, rollbackOutcome, runUrl }: PastStaging): {
  title: string;
  body: string;
} {
  const after =
    rollbackOutcome === "skipped"
      ? "Production's own smoke check did not roll it back."
      : `Production's own smoke check failed on it; the rollback ended: ${rollbackOutcome || "unknown"}.`;
  return {
    title: `Deploy web: ${head.slice(0, 12)} was deployed to production past staging`,
    body: [
      `${actor} started Deploy web with past_staging, so ${head} was deployed to production without passing staging. CI's Check and Web e2e had passed on it.`,
      "",
      `- Run: ${runUrl}`,
      `- ${after}`,
      "",
      "Close this once staging works again and a commit has gone the usual way.",
    ].join("\n"),
  };
}

async function reportPastStaging(): Promise<void> {
  const issue = pastStagingIssue({
    head: env("HEAD_SHA"),
    actor: env("ACTOR"),
    rollbackOutcome: env("ROLLBACK_OUTCOME"),
    runUrl: runUrl(),
  });
  console.log(`opened ${await openIssue(realIo, env("GITHUB_REPOSITORY"), env("GITHUB_TOKEN"), issue)}`);
}

const runUrl = (): string =>
  `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/actions/runs/${env("GITHUB_RUN_ID")}`;

async function reportMissed(): Promise<void> {
  const target = { repository: env("GITHUB_REPOSITORY"), token: env("GITHUB_TOKEN") };
  // An unreadable head counts as this commit: one issue too many is better than a silence.
  const newest = await api(realIo, target, "commits/dev").then(
    (commit) => String(field(commit, "sha")),
    () => undefined,
  );
  const issue = missedIssue({
    head: env("HEAD_SHA"),
    newest,
    gate: env("GATE"),
    build: env("BUILD"),
    staging: env("STAGING"),
    runUrl: runUrl(),
  });
  if (issue === undefined) return console.log(`a newer dev commit, ${newest}, carries ${env("HEAD_SHA")}`);
  console.log(`opened ${await openIssue(realIo, target.repository, target.token, issue)}`);
}

async function before(): Promise<void> {
  const status = await deployWrangler(
    ["deployments", "status", "--json"],
    process.env,
    ROOT,
    { spawn: spawnWrangler, log: (line) => console.error(line) },
    true,
  );
  if (status.code !== 0) throw new Error(`deploy-web-rollback.ts: wrangler deployments status exited ${status.code}`);
  const version = activeVersion(JSON.parse(status.stdout));
  const sha = await liveCommit(realIo, env("ORIGIN"));
  output({ version, sha: sha ?? "" });
  console.log(`live before this deploy: version ${version || "none"}, commit ${sha ?? "none named"}`);
}

async function rolledBack(): Promise<void> {
  const rollback: Rollback = {
    stage: env("STAGE"),
    origins: env("ORIGINS")
      .split(" ")
      .filter((origin) => origin !== ""),
    head: env("HEAD_SHA"),
    previous: env("PREVIOUS_SHA"),
    rollbackOutcome: env("ROLLBACK_OUTCOME"),
    runUrl: runUrl(),
    forced: env("SMOKE_FAIL") === "true",
  };
  const timing = { deadlineMs: 3 * 60_000, intervalMs: 10_000 };
  const restored =
    rollback.rollbackOutcome === "success" &&
    rollback.previous !== "" &&
    rollback.origins.length > 0 &&
    // A host whose read throws counts as not restored, so the issue is still opened and says so.
    (
      await Promise.allSettled(rollback.origins.map((origin) => awaitLive(realIo, origin, rollback.previous, timing)))
    ).every((read) => read.status === "fulfilled" && read.value);
  const url = await openIssue(realIo, env("GITHUB_REPOSITORY"), env("GITHUB_TOKEN"), rollbackIssue(rollback, restored));
  console.log(`opened ${url}`);
  if (!restored) {
    console.log(
      `::error title=Deploy web rollback::${rollback.origins.join(" and ")} not confirmed on the previous build`,
    );
    process.exit(1);
  }
}

if (import.meta.main) {
  const modes: Record<string, () => Promise<void>> = {
    before,
    "rolled-back": rolledBack,
    missed: reportMissed,
    "past-staging": reportPastStaging,
  };
  const mode = modes[Bun.argv[2] ?? ""];
  if (mode === undefined) throw new Error(`deploy-web-rollback.ts: unknown mode ${Bun.argv[2]}`);
  await mode();
}
