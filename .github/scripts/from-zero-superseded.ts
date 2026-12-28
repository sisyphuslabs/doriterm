#!/usr/bin/env bun
/**
 * Cancels the From zero runs that a push to dev made pointless: those of older commits, which would hold five runners for
 * about 40 minutes beside the newer one (#4090). A commit whose version has no tag yet may still be released, whatever
 * branch it came from. Its run is what the tag waits for, so nothing cancels it, and it cancels nothing itself (#4753).
 *
 * Env: HEAD_SHA, GITHUB_REPOSITORY, GITHUB_TOKEN (actions: write), WORKFLOW (from-zero.yml), BRANCH (dev), GITHUB_STEP_SUMMARY.
 */
import { appendFileSync } from "node:fs";
import { env, field } from "./deploy-web-gate.ts";

export interface Run {
  readonly id: number;
  readonly sha: string;
}

export interface History {
  /** Whether `older` lies before `newer` on dev. */
  readonly before: (older: string, newer: string) => Promise<boolean>;
  /** Whether the version this commit carries has no tag yet. */
  readonly untagged: (sha: string) => Promise<boolean>;
}

/** The unfinished runs that a push of `head` makes pointless. */
export async function superseded(head: string, unfinished: readonly Run[], history: History): Promise<readonly Run[]> {
  if (await history.untagged(head)) return [];
  const pointless = await Promise.all(
    unfinished.map(
      async ({ sha }) => sha !== head && (await history.before(sha, head)) && !(await history.untagged(sha)),
    ),
  );
  return unfinished.filter((_, index) => pointless[index]);
}

export const historyOf = (repo: string): History => ({
  before: async (older, newer) =>
    (await Bun.$`git merge-base --is-ancestor ${older} ${newer}`.cwd(repo).nothrow().quiet()).exitCode === 0,
  untagged: async (sha) => {
    const text = await Bun.$`git show ${`${sha}:apps/desktop/package.json`}`.cwd(repo).text();
    const tag = `v${String(field(JSON.parse(text), "version"))}`;
    return (await Bun.$`git tag --list ${tag}`.cwd(repo).text()).trim() === "";
  },
});

const UNFINISHED = ["queued", "in_progress", "waiting", "pending", "requested"] as const;

const api = (path: string, method = "GET"): Promise<Response> =>
  fetch(`https://api.github.com/repos/${env("GITHUB_REPOSITORY")}/actions/${path}`, {
    method,
    headers: { authorization: `Bearer ${env("GITHUB_TOKEN")}`, accept: "application/vnd.github+json" },
  });

async function main(): Promise<void> {
  const lists = await Promise.all(
    UNFINISHED.map(async (status) => {
      const path = `workflows/${env("WORKFLOW")}/runs?branch=${encodeURIComponent(env("BRANCH"))}&status=${status}&per_page=100`;
      const response = await api(path);
      if (!response.ok) throw new Error(`${path} -> ${response.status} ${await response.text()}`);
      return (field(await response.json(), "workflow_runs") ?? []) as unknown[];
    }),
  );
  const unfinished = new Map(lists.flat().map((run) => [Number(field(run, "id")), String(field(run, "head_sha"))]));
  const runs = [...unfinished].map(([id, sha]) => ({ id, sha }));
  const cancelled = await superseded(env("HEAD_SHA"), runs, historyOf("."));
  for (const { id, sha } of cancelled) {
    // oxlint-disable-next-line no-await-in-loop -- one request after the other
    const { status } = await api(`runs/${id}/cancel`, "POST");
    // 409: it ended by itself meanwhile.
    if (status !== 202 && status !== 409) throw new Error(`cancelling run ${id} -> ${status}`);
    console.log(`cancelled the run of ${sha}: ${id}`);
  }
  const kept = runs.filter((run) => !cancelled.includes(run));
  const words = `${cancelled.length} older From zero runs cancelled, ${kept.length} left alone`;
  console.log(words);
  appendFileSync(env("GITHUB_STEP_SUMMARY"), `${words}\n`);
}

if (import.meta.main) await main();
