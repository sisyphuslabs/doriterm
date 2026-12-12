// The GitHub REST calls the E2B dispatcher and its sweep make, with the doriterm-ci-e2b App's installation token: the
// run's jobs (actions: read), JIT runner configs and runner cleanup in the org's doriterm-e2b runner group
// (organization self-hosted runners: write), and cancelling a run the dispatcher cannot serve (actions: write).
import type { TokenSource } from "./app-token.ts";
import { REPO } from "./naming.ts";

const ORG = REPO.split("/")[0];

export type JobStatus = "queued" | "in_progress" | "completed" | "waiting" | "requested" | "pending";
export type Job = { id: number; name: string; status: JobStatus; labels: string[]; run_attempt: number };
export type Run = { id: number; status: string; head_sha: string };
export type Runner = { id: number; name: string; status: "online" | "offline"; busy: boolean };

export type GitHub = ReturnType<typeof github>;

export function github(token: TokenSource) {
  /** `conflict: true` answers undefined for a 409 instead of throwing. */
  async function call<T>(path: string, init: { method?: string; body?: unknown; conflict?: boolean } = {}): Promise<T> {
    const response = await fetch(`https://api.github.com${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${await token()}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (init.conflict === true && response.status === 409) return undefined as T;
    if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 || response.status === 202 ? (undefined as T) : ((await response.json()) as T);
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
  };
}
