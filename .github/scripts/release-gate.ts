#!/usr/bin/env bun
/**
 * Refuses a release whose commit has not passed CI and From zero: both must have a completed, successful run for a dev
 * push of that very commit. v0.1.130 was tagged on its version bump's merge while only the commit before it was green.
 *
 * release.yml's Version job runs it on a tag push, before anything is built. Run it by hand before tagging:
 *   GITHUB_TOKEN=... GITHUB_REPOSITORY=sisyphuslabs/doriterm bun .github/scripts/release-gate.ts <full commit sha>
 */
export const REQUIRED = { CI: "ci.yml", "From zero": "from-zero.yml" } as const;

interface Run {
  readonly id: number;
  readonly head_sha: string;
  readonly status: string;
  readonly conclusion: string | null;
}

/** Why the newest run of a required workflow does not clear this commit, or null when it does. */
export function refusal(name: string, sha: string, run: Run | undefined): string | null {
  if (run === undefined) return `${name} has no run for a dev push of ${sha}`;
  if (run.head_sha !== sha) return `${name} run ${run.id} is for ${run.head_sha}, not ${sha}`;
  if (run.status !== "completed") return `${name} run ${run.id} is ${run.status}`;
  return run.conclusion === "success" ? null : `${name} run ${run.id} ended ${run.conclusion ?? "without a result"}`;
}

export async function refusals(
  sha: string,
  repository: string,
  token: string,
  get: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<string[]> {
  const found = await Promise.all(
    Object.entries(REQUIRED).map(async ([name, file]) => {
      const query = new URLSearchParams({ head_sha: sha, branch: "dev", event: "push", per_page: "1" });
      const url = `https://api.github.com/repos/${repository}/actions/workflows/${file}/runs?${query.toString()}`;
      const response = await get(url, {
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
      });
      if (!response.ok) throw new Error(`${url} -> ${response.status}`);
      const { workflow_runs: runs } = (await response.json()) as { workflow_runs: Run[] };
      return refusal(name, sha, runs[0]);
    }),
  );
  return found.filter((reason) => reason !== null);
}

if (import.meta.main) {
  const sha = Bun.argv[2] ?? "";
  const { GITHUB_REPOSITORY: repository = "", GITHUB_TOKEN: token = "" } = process.env;
  try {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`"${sha}" is not a full commit sha`);
    if (repository === "" || token === "") throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN must be set");
    const reasons = await refusals(sha, repository, token);
    for (const reason of reasons) console.error(`::error title=Release refused::${reason}`);
    if (reasons.length > 0) process.exit(1);
    console.log(`${Object.keys(REQUIRED).join(" and ")} passed on ${sha}`);
  } catch (error) {
    console.error(`::error title=Release refused::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
