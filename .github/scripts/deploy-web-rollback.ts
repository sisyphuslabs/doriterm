#!/usr/bin/env bun
/**
 * The smoke check's rollback in Deploy web (deploy-web.yml). Before a deploy, `bun deploy-web-rollback.ts before`
 * asks wrangler for the Worker version that is live and the commit its /build.json names. When the smoke check after the deploy
 * fails, the workflow redeploys that version (wrangler rollback), and `bun deploy-web-rollback.ts rolled-back` waits
 * for every origin in ORIGINS to name the previous commit again and opens an issue either way; it fails when the previous build is
 * not live again, so the run says so.
 *
 * Env: ORIGIN (before), ORIGINS (rolled-back), WRANGLER and WRANGLER_ENV (for `wrangler deployments status --json`), STAGE, HEAD_SHA, PREVIOUS_SHA, ROLLBACK_OUTCOME,
 * SMOKE_FAIL, GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_SERVER_URL, GITHUB_RUN_ID and GITHUB_OUTPUT.
 */
import { env, field, type Io, liveCommit, output, poll, realIo, type Timing } from "./deploy-web-gate.ts";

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
      "",
      "Fix forward with a new commit, or revert the change; the next commit that passes CI's Check deploys again.",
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

async function before(): Promise<void> {
  const status = await Bun.$`bunx ${env("WRANGLER")} deployments status --json --env ${env("WRANGLER_ENV")}`.text();
  const version = activeVersion(JSON.parse(status));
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
    runUrl: `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/actions/runs/${env("GITHUB_RUN_ID")}`,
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
  const modes: Record<string, () => Promise<void>> = { before, "rolled-back": rolledBack };
  const mode = modes[Bun.argv[2] ?? ""];
  if (mode === undefined) throw new Error(`deploy-web-rollback.ts: unknown mode ${Bun.argv[2]}`);
  await mode();
}
