#!/usr/bin/env bun
// Serves CI and Deploy web runs' routed jobs with single-job runners on E2B (doriterm#3257). One process serves every
// run it is given, with one poll loop: each queued job whose labels name `doriterm-ci-<run_id>-<job>` gets a JIT runner
// of that name in the doriterm-e2b runner group and a fresh sandbox from the doriterm-ci template that starts it. A
// runner takes exactly one job, and its sandbox is killed when that job completes. A run is cancelled for one reason
// only: E2B cannot start a sandbox, so the run fails where everyone sees it instead of waiting a day for a runner. A
// GitHub read that fails (a rate limit, a 5xx, a dropped connection) is tried again after a growing wait and never
// cancels anything: on 2026-12-01 one dispatcher per run exhausted the App's rate limit and each then cancelled its
// run. A round reads two calls per open run, and the wait between rounds grows with the number of open runs. Each
// run's sandboxes and runners are swept when it ends, and its sandbox-seconds and their price go to the step summary.
// Env: RUN_ID (one id, or several separated by commas), APP_ID and APP_PRIVATE_KEY (the doriterm-ci-e2b App),
// RUNNER_GROUP_ID, E2B_API_KEY, GITHUB_STEP_SUMMARY.
import { appendFileSync } from "node:fs";
import { Sandbox } from "e2b";
import { appTokens } from "./app-token.ts";
import { github, type Job } from "./github.ts";
import {
  idempotencyKey,
  routedJob,
  RUNNER_LABELS,
  runnerName,
  sandboxMetadata,
  TEMPLATE,
  type RoutedJob,
} from "./naming.ts";
import { HARD_TIMEOUT_MS, sweepRun } from "./sweep.ts";

const POLL_MS = 5_000;
// A round costs two reads per open run; this spacing keeps any number of runs under about 40 reads a minute.
const POLL_MS_PER_RUN = 3_000;
const READ_RETRY_MAX_MS = 60_000;
const CREATE_ATTEMPTS = 3;

class SandboxStartError extends Error {}
// E2B's published rates for the template's 8 vCPU and 8 GiB, per second of a running sandbox.
const USD_PER_SECOND = 8 * 0.000014 + 8 * 0.0000045;

const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
};

type Served = { readonly job: string; readonly sandboxId: string; readonly startedAt: number; endedAt?: number };

async function serve(job: Job, routed: RoutedJob, sha: string, groupId: number, gh: ReturnType<typeof github>) {
  const name = runnerName(routed, job.run_attempt);
  const jit = await gh.jitConfig(name, groupId, [...RUNNER_LABELS, routed.label]);
  if (jit === undefined) return undefined;
  for (let attempt = 1; ; attempt++) {
    try {
      // The same key on every attempt: a create whose reply was lost returns the sandbox it made, never a second one.
      // oxlint-disable-next-line no-await-in-loop -- a retry follows only a failed attempt
      const sandbox = await Sandbox.create(TEMPLATE, {
        timeoutMs: HARD_TIMEOUT_MS,
        metadata: sandboxMetadata(routed, sha),
        idempotencyKey: idempotencyKey(routed, job.id),
      });
      // oxlint-disable-next-line no-await-in-loop -- the runner starts in the sandbox this attempt made
      await sandbox.commands.run('cd ~/actions-runner && exec ./run.sh --jitconfig "$JIT"', {
        background: true,
        envs: { JIT: jit },
      });
      console.log(`${routed.job}: runner ${name} in sandbox ${sandbox.sandboxId}`);
      return sandbox.sandboxId;
    } catch (error) {
      if (attempt >= CREATE_ATTEMPTS) throw new SandboxStartError(`${routed.job}: ${String(error)}`, { cause: error });
      console.log(`${routed.job}: sandbox start failed (attempt ${attempt}), retrying: ${String(error)}`);
      // oxlint-disable-next-line no-await-in-loop -- the back-off between attempts
      await Bun.sleep(attempt * 2_000);
    }
  }
}

type Serving = {
  readonly runId: string;
  readonly sha: string;
  readonly served: Map<number, Served>;
  /** Jobs whose runner name was registered already, and when that was last seen. */
  readonly others: Map<number, number>;
};

// A registration whose dispatcher died before it started the sandbox stays offline for ever; after this long a job
// still queued behind one gets its registration removed and a runner of this dispatcher.
const RECLAIM_MS = 120_000;

async function main(): Promise<void> {
  const runIds = required("RUN_ID")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "");
  // The ids go into API paths; a manual run's input is the only place one is typed by hand.
  for (const id of runIds) if (!/^[1-9]\d*$/.test(id)) throw new Error(`RUN_ID holds "${id}", not a run id`);
  const groupId = Number(required("RUNNER_GROUP_ID"));
  const gh = github(appTokens(required("APP_ID"), required("APP_PRIVATE_KEY")));
  const open = new Map<string, Serving | undefined>(runIds.map((id) => [id, undefined]));

  // One poll of one run: every newly queued routed job gets its runner and every finished one loses its sandbox.
  // Answers whether the run has completed.
  const tick = async (runId: string): Promise<boolean> => {
    const [run, jobs] = await Promise.all([gh.run(runId), gh.jobs(runId)]);
    // Jobs in `others` have a runner another dispatcher registered first (a run served by hand beside this one).
    const state = open.get(runId) ?? { runId, sha: run.head_sha, served: new Map(), others: new Map() };
    open.set(runId, state);
    await Promise.all(
      jobs.map(async (job) => {
        const routed = routedJob(job.labels);
        if (routed === undefined || routed.runId !== runId) return;
        const known = state.served.get(job.id);
        const since = state.others.get(job.id);
        if (known === undefined && job.status === "queued" && since !== undefined) {
          if (Date.now() - since < RECLAIM_MS) return;
          const name = runnerName(routed, job.run_attempt);
          const stale = (await gh.runners(groupId)).find((runner) => runner.name === name);
          if (stale !== undefined && (stale.status === "online" || stale.busy)) {
            state.others.set(job.id, Date.now());
            return;
          }
          if (stale !== undefined) await gh.deleteRunner(stale.id);
          state.others.delete(job.id);
          console.log(`${routed.job}: the other dispatcher's runner never came online, serving it`);
        }
        if (known === undefined && job.status === "queued" && !state.others.has(job.id)) {
          const sandboxId = await serve(job, routed, state.sha, groupId, gh);
          if (sandboxId === undefined) {
            state.others.set(job.id, Date.now());
            console.log(`${routed.job}: another dispatcher's runner serves it`);
            return;
          }
          state.served.set(job.id, { job: routed.job, sandboxId, startedAt: Date.now() });
        } else if (known !== undefined && known.endedAt === undefined && job.status === "completed") {
          await Sandbox.kill(known.sandboxId);
          known.endedAt = Date.now();
          console.log(`${known.job}: completed, sandbox ${known.sandboxId} killed`);
        }
      }),
    );
    return run.status === "completed";
  };

  const close = async (runId: string): Promise<void> => {
    const served = open.get(runId)?.served ?? new Map<number, Served>();
    // The run leaves `open` only once its sweep succeeded; a sweep that fails is tried again on the next round.
    const swept = await sweepRun(gh, groupId, runId);
    open.delete(runId);
    const end = Date.now();
    const seconds = [...served.values()].reduce((sum, s) => sum + ((s.endedAt ?? end) - s.startedAt) / 1000, 0);
    const summary = [
      `### E2B runners for run ${runId}`,
      `- jobs served: ${served.size}`,
      `- sandbox-seconds: ${seconds.toFixed(0)} (~$${(seconds * USD_PER_SECOND).toFixed(3)} at published rates)`,
      `- swept at the end: ${swept.sandboxes} sandboxes, ${swept.runners} runners`,
      `- left under the prefix: ${swept.leftSandboxes} sandboxes, ${swept.leftRunners} runners`,
    ].join("\n");
    console.log(summary);
    const file = process.env["GITHUB_STEP_SUMMARY"];
    if (file !== undefined) appendFileSync(file, `${summary}\n`);
  };

  let retryMs = POLL_MS;
  let unserved = 0;
  while (open.size > 0) {
    let failed = false;
    for (const runId of open.keys()) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- one run after another keeps the reads spaced
        if (await tick(runId)) await close(runId);
      } catch (error) {
        if (error instanceof SandboxStartError) {
          console.log(`::error::E2B could not start a sandbox (${error.message}); cancelling run ${runId}`);
          unserved++;
          // oxlint-disable-next-line no-await-in-loop -- the run's end is settled before the next run is read
          await gh.cancelRun(runId).catch((cause) => console.log(`cancelling run ${runId} failed: ${String(cause)}`));
          // oxlint-disable-next-line no-await-in-loop -- as above
          await close(runId).catch((cause) => console.log(`sweeping run ${runId} failed: ${String(cause)}`));
        } else {
          failed = true;
          console.log(`run ${runId}: a read failed, trying again: ${String(error).slice(0, 200)}`);
        }
      }
    }
    retryMs = failed ? Math.min(retryMs * 2, READ_RETRY_MAX_MS) : POLL_MS;
    // oxlint-disable-next-line no-await-in-loop -- the wait between rounds
    if (open.size > 0) await Bun.sleep(failed ? retryMs : Math.max(POLL_MS, open.size * POLL_MS_PER_RUN));
  }
  if (unserved > 0) throw new Error(`${unserved} run(s) cancelled: E2B could not start a sandbox`);
}

await main();
