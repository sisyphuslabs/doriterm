#!/usr/bin/env bun
// Serves the CI and Deploy web runs it is given (RUN_ID: one id, or several separated by commas) until they end, with
// the dispatcher in dispatcher.ts: e2b-runners.yml's manual run, or its per-run job while DORITERM_E2B_HOSTED_DISPATCH
// is 'on'. The standing process that also finds dev's new runs is poller.ts. Each run's sandbox-seconds and their price
// go to the step summary. Env: RUN_ID, APP_ID and APP_PRIVATE_KEY (the doriterm-ci-e2b App), RUNNER_GROUP_ID,
// E2B_API_KEY, GITHUB_STEP_SUMMARY.
import { appendFileSync } from "node:fs";
import { appTokens } from "./app-token.ts";
import { dispatcher, realClock } from "./dispatcher.ts";
import { github } from "./github.ts";
import { e2bSandboxes } from "./sandboxes.ts";
import { sweepRun } from "./sweep.ts";

export const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
};

/** The dispatcher with the real GitHub App, E2B and sweep, from the environment. */
export function fromEnv() {
  const groupId = Number(required("RUNNER_GROUP_ID"));
  const gh = github(appTokens(required("APP_ID"), required("APP_PRIVATE_KEY")));
  const file = process.env["GITHUB_STEP_SUMMARY"];
  return {
    gh,
    dispatch: dispatcher({
      gh,
      sandboxes: e2bSandboxes(),
      sweep: (runId) => sweepRun(gh, groupId, runId),
      groupId,
      ...(file === undefined ? {} : { summary: (text: string) => appendFileSync(file, text) }),
    }),
  };
}

if (import.meta.main) {
  const runIds = required("RUN_ID")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "");
  // The ids go into API paths; a manual run's input is the only place one is typed by hand.
  for (const id of runIds) if (!/^[1-9]\d*$/.test(id)) throw new Error(`RUN_ID holds "${id}", not a run id`);
  const { dispatch } = fromEnv();
  for (const id of runIds) dispatch.add(id);
  while (dispatch.openRuns().length > 0) {
    // oxlint-disable-next-line no-await-in-loop -- one round after another
    await dispatch.round();
    // oxlint-disable-next-line no-await-in-loop -- the wait between rounds
    if (dispatch.openRuns().length > 0) await realClock.sleep(dispatch.spacing());
  }
  await dispatch.settle();
  if (dispatch.unserved() > 0)
    throw new Error(`${dispatch.unserved()} run(s) cancelled: E2B could not start a sandbox`);
}
