// The GitHub REST calls the E2B dispatcher and its sweep make, with the doriterm-ci-e2b App's installation token: the
// run's jobs (actions: read), JIT runner configs and runner cleanup in the org's doriterm-e2b runner group
// (organization self-hosted runners: write), and cancelling a run the dispatcher cannot serve (actions: write).
// Every GET is conditional: it sends the ETag of the last answer for that path, and GitHub answers an unchanged list
// with 304, which does not count against the installation's 5000 requests an hour (doriterm#3870). So the dispatcher
// can look for new runs every couple of seconds and pay only when something changed.
import type { TokenSource } from "./app-token.ts";
import { REPO } from "./naming.ts";

const ORG = REPO.split("/")[0];
/** Paths whose last answer is kept for a conditional GET; a long-lived poller reads a bounded set of them. */
const CACHED_PATHS = 512;

export type JobStatus = "queued" | "in_progress" | "completed" | "waiting" | "requested" | "pending";
export type Job = { id: number; name: string; status: JobStatus; labels: string[]; run_attempt: number };
export type Run = { id: number; status: string; head_sha: string };
export type ListedRun = Run & { event: string; created_at: string; path: string };
export type Runner = { id: number; name: string; status: "online" | "offline"; busy: boolean };
/** The installation's rate limit as the last answer reported it. */
export type Budget = { limit: number; remaining: number; resetAt: number };

export type GitHub = ReturnType<typeof github>;

export function github(token: TokenSource, fetchImpl: typeof fetch = fetch) {
  const cache = new Map<string, { etag: string; body: unknown }>();
  let budget: Budget | undefined;

  /** `conflict: true` answers undefined for a 409 instead of throwing. */
  async function call<T>(path: string, init: { method?: string; body?: unknown; conflict?: boolean } = {}): Promise<T> {
    const method = init.method ?? "GET";
    const cached = method === "GET" ? cache.get(path) : undefined;
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await token()}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(cached === undefined ? {} : { "if-none-match": cached.etag }),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    const remaining = Number(response.headers.get("x-ratelimit-remaining") ?? Number.NaN);
    const limit = Number(response.headers.get("x-ratelimit-limit") ?? Number.NaN);
    const reset = Number(response.headers.get("x-ratelimit-reset") ?? Number.NaN);
    if (Number.isFinite(remaining) && Number.isFinite(limit) && Number.isFinite(reset)) {
      budget = { limit, remaining, resetAt: reset * 1000 };
    }
    if (cached !== undefined && response.status === 304) {
      // Most recently used last, so the oldest entry is the first one dropped.
      cache.delete(path);
      cache.set(path, cached);
      return cached.body as T;
    }
    if (init.conflict === true && response.status === 409) return undefined as T;
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    if (response.status === 204 || response.status === 202) return undefined as T;
    const body = (await response.json()) as T;
    const etag = response.headers.get("etag");
    if (method === "GET" && etag !== null) {
      cache.delete(path);
      cache.set(path, { etag, body });
      if (cache.size > CACHED_PATHS) cache.delete(cache.keys().next().value as string);
    }
    return body;
  }

  async function pages<T>(path: string, key: string): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const sep = path.includes("?") ? "&" : "?";
      // oxlint-disable-next-line no-await-in-loop -- a short page is the only sign the list has ended
      const batch = (await call<Record<string, T[]>>(`${path}${sep}per_page=100&page=${page}`))[key] ?? [];
      items.push(...batch);
      if (batch.length < 100) return items;
    }
  }

  return {
    run: (runId: string) => call<Run>(`/repos/${REPO}/actions/runs/${runId}`),
    jobs: (runId: string) => pages<Job>(`/repos/${REPO}/actions/runs/${runId}/jobs?filter=latest`, "jobs"),
    /** dev's runs of every workflow in one state, newest first (the dispatcher keeps the ones it serves). */
    devRuns: (status: "queued" | "in_progress") =>
      pages<ListedRun>(`/repos/${REPO}/actions/runs?branch=dev&status=${status}`, "workflow_runs"),
    cancelRun: (runId: string) => call<void>(`/repos/${REPO}/actions/runs/${runId}/cancel`, { method: "POST" }),
    /** `undefined` when a runner of this name is registered already: another dispatcher serves that job. */
    jitConfig: async (name: string, groupId: number, labels: readonly string[]): Promise<string | undefined> =>
      (
        await call<{ encoded_jit_config: string } | undefined>(`/orgs/${ORG}/actions/runners/generate-jitconfig`, {
          method: "POST",
          body: { name, runner_group_id: groupId, labels, work_folder: "_work" },
          conflict: true,
        })
      )?.encoded_jit_config,
    runners: (groupId: number) => pages<Runner>(`/orgs/${ORG}/actions/runner-groups/${groupId}/runners`, "runners"),
    deleteRunner: (id: number) => call<void>(`/orgs/${ORG}/actions/runners/${id}`, { method: "DELETE" }),
    /** What the last answer said about the rate limit, if any answer carried it. */
    budget: (): Budget | undefined => budget,
  };
}
