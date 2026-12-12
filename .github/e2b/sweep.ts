#!/usr/bin/env bun
// What a CI run on E2B leaves behind is removed twice: by the dispatcher when its run completes (sweepRun), and hourly
// for anything a dispatcher that died could not remove (sweepStale). A sandbox also carries E2B's own hard timeout, so
// even a missed sweep never runs past it. Each sweep reads the prefix back and prints what is left.
// Env: APP_ID and APP_PRIVATE_KEY (the doriterm-ci-e2b App), RUNNER_GROUP_ID, E2B_API_KEY.
import { Sandbox, type SandboxInfo } from "e2b";
import { appTokens } from "./app-token.ts";
import { github, type GitHub, type Runner } from "./github.ts";
import { REPO, runIdOfRunner, runnerPrefix } from "./naming.ts";

export const HARD_TIMEOUT_MS = 60 * 60_000;

async function sandboxes(metadata: Record<string, string>): Promise<SandboxInfo[]> {
  const paginator = Sandbox.list({ query: { metadata, state: ["running", "paused"] } });
  const found: SandboxInfo[] = [];
  // oxlint-disable-next-line no-await-in-loop -- a page's cursor comes from the page before it
  while (paginator.hasNext) found.push(...(await paginator.nextItems()));
  return found;
}

export type Swept = { sandboxes: number; runners: number; leftSandboxes: number; leftRunners: number };

async function remove(
  gh: GitHub,
  groupId: number,
  doomed: (box: SandboxInfo) => Promise<boolean>,
  doomedRunner: (name: string) => Promise<boolean>,
  scope: Record<string, string>,
): Promise<Swept> {
  const found = await sandboxes(scope);
  const boxes = (await Promise.all(found.map(async (box) => ((await doomed(box)) ? [box] : [])))).flat();
  await Promise.all(boxes.map((box) => Sandbox.kill(box.sandboxId)));
  const ours = async (): Promise<Runner[]> => {
    const listed = await gh.runners(groupId);
    return (await Promise.all(listed.map(async (r) => ((await doomedRunner(r.name)) ? [r] : [])))).flat();
  };
  const idle = (await ours()).filter((runner) => !runner.busy);
  await Promise.all(idle.map((runner) => gh.deleteRunner(runner.id)));
  const [leftSandboxes, leftRunners] = await Promise.all([sandboxes(scope), ours()]);
  return {
    sandboxes: boxes.length,
    runners: idle.length,
    leftSandboxes: leftSandboxes.length,
    leftRunners: leftRunners.length,
  };
}

export function sweepRun(gh: GitHub, groupId: number, runId: string): Promise<Swept> {
  const prefix = runnerPrefix(runId);
  return remove(
    gh,
    groupId,
    async () => true,
    async (name) => name.startsWith(prefix),
    { repo: REPO, run_id: runId },
  );
}

/** Sandboxes past the hard limit or of a completed run, and idle runners of a completed run. */
export function sweepStale(gh: GitHub, groupId: number, now = Date.now()): Promise<Swept> {
  const completed = new Map<string, Promise<boolean>>();
  const runDone = (runId: string): Promise<boolean> => {
    const known = completed.get(runId) ?? gh.run(runId).then((run) => run.status === "completed");
    completed.set(runId, known);
    return known;
  };
  return remove(
    gh,
    groupId,
    async (box) =>
      now - box.startedAt.getTime() > HARD_TIMEOUT_MS ||
      (box.metadata["run_id"] !== undefined && (await runDone(box.metadata["run_id"]))),
    async (name) => {
      const runId = runIdOfRunner(name);
      return runId !== undefined && (await runDone(runId));
    },
    { repo: REPO },
  );
}

if (import.meta.main) {
  const appId = process.env["APP_ID"];
  const key = process.env["APP_PRIVATE_KEY"];
  const groupId = Number(process.env["RUNNER_GROUP_ID"]);
  // An unset repository variable or secret arrives as an empty string, and Number("") is 0.
  if (!appId || !key || !Number.isInteger(groupId) || groupId < 1) {
    throw new Error("APP_ID, APP_PRIVATE_KEY and RUNNER_GROUP_ID are required");
  }
  const swept = await sweepStale(github(appTokens(appId, key)), groupId);
  console.log(`sweep: killed ${swept.sandboxes} sandboxes, deleted ${swept.runners} runners`);
  console.log(`left under the prefix: ${swept.leftSandboxes} sandboxes, ${swept.leftRunners} stale runners`);
}
