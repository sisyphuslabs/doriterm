#!/usr/bin/env bun
// Serves one CI run's routed jobs with single-job runners on E2B (doriterm#3257). Until the run completes it polls the
// run's jobs; each queued job whose labels name `doriterm-ci-<run_id>-<job>` gets a JIT runner of that name in the
// doriterm-e2b runner group and a fresh sandbox from the doriterm-ci template that starts it. A runner takes exactly
// one job, and its sandbox is killed when that job completes. When E2B cannot start a sandbox the run is cancelled,
// so it fails where everyone sees it instead of waiting a day for a runner. Whatever happens, the run's sandboxes and
// runners are swept at the end, and the run's sandbox-seconds and their price go to the step summary.
// Env: RUN_ID, APP_ID and APP_PRIVATE_KEY (the doriterm-ci-e2b App), RUNNER_GROUP_ID, E2B_API_KEY,
// GITHUB_STEP_SUMMARY.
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
const CREATE_ATTEMPTS = 3;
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
      if (attempt >= CREATE_ATTEMPTS) throw error;
      console.log(`${routed.job}: sandbox start failed (attempt ${attempt}), retrying: ${String(error)}`);
      // oxlint-disable-next-line no-await-in-loop -- the back-off between attempts
      await Bun.sleep(attempt * 2_000);
    }
  }
}

async function main(): Promise<void> {
  const runId = required("RUN_ID");
  const groupId = Number(required("RUNNER_GROUP_ID"));
  const gh = github(appTokens(required("APP_ID"), required("APP_PRIVATE_KEY")));
  const { head_sha: sha } = await gh.run(runId);
  const served = new Map<number, Served>();
  // Jobs whose runner another dispatcher registered first (a run served by hand beside the automatic one): theirs.
  const others = new Set<number>();
  // One poll: every newly queued routed job gets its runner and every finished one loses its sandbox, all at once.
  const tick = async (): Promise<boolean> => {
    const [run, jobs] = await Promise.all([gh.run(runId), gh.jobs(runId)]);
    await Promise.all(
      jobs.map(async (job) => {
        const routed = routedJob(job.labels);
        if (routed === undefined || routed.runId !== runId) return;
        const known = served.get(job.id);
        if (known === undefined && job.status === "queued" && !others.has(job.id)) {
          const sandboxId = await serve(job, routed, sha, groupId, gh);
          if (sandboxId === undefined) {
            others.add(job.id);
            console.log(`${routed.job}: another dispatcher's runner serves it`);
            return;
          }
          served.set(job.id, { job: routed.job, sandboxId, startedAt: Date.now() });
        } else if (known !== undefined && known.endedAt === undefined && job.status === "completed") {
          await Sandbox.kill(known.sandboxId);
          known.endedAt = Date.now();
          console.log(`${known.job}: completed, sandbox ${known.sandboxId} killed`);
        }
      }),
    );
    if (run.status === "completed") return true;
    await Bun.sleep(POLL_MS);
    return false;
  };
  try {
    // oxlint-disable-next-line no-await-in-loop -- each poll reads the state the last one left
    while (!(await tick()));
  } catch (error) {
    console.log(`::error::the E2B dispatcher stopped: ${String(error)}; cancelling run ${runId}`);
    await gh.cancelRun(runId);
    throw error;
  } finally {
    const swept = await sweepRun(gh, groupId, runId);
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
  }
}

await main();
