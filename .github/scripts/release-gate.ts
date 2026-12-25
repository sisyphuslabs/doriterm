#!/usr/bin/env bun
/**
 * Refuses a release whose commit has not passed CI and From zero: both must have a completed, successful run for a dev
 * push of that very commit. v0.1.130 was tagged on its version bump's merge while only the commit before it was green.
 *
 * A patch release (one fix on top of the last tag) is never a commit of dev. For it, both workflows must have passed on
 * that very commit as runs started by hand on the branch named after its tag, release/vX.Y.Z (docs/releasing.md). Such a
 * run never replaces one of dev: a commit that failed there stays refused.
 *
 * release.yml's Version job runs it on a tag push, before anything is built. Run it by hand before tagging:
 *   GITHUB_TOKEN=... GITHUB_REPOSITORY=sisyphuslabs/doriterm bun .github/scripts/release-gate.ts <full commit sha> [vX.Y.Z]
 */
export const REQUIRED = { CI: "ci.yml", "From zero": "from-zero.yml" } as const;

interface Run {
  readonly id: number;
  readonly head_sha: string;
  readonly status: string;
  readonly conclusion: string | null;
}

/** The branch a patch release is built on, or undefined for a tag that is not a plain version. */
export const patchBranch = (tag: string): string | undefined =>
  /^v\d+\.\d+\.\d+$/.test(tag) ? `release/${tag}` : undefined;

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
  tag = "",
  get: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<string[]> {
  const newest = async (file: string, branch: string, event: string): Promise<Run | undefined> => {
    const query = new URLSearchParams({ head_sha: sha, branch, event, per_page: "1" });
    const url = `https://api.github.com/repos/${repository}/actions/workflows/${file}/runs?${query.toString()}`;
    const response = await get(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    });
    if (!response.ok) throw new Error(`${url} -> ${response.status}`);
    const { workflow_runs: runs } = (await response.json()) as { workflow_runs: Run[] };
    return runs[0];
  };
  const patch = patchBranch(tag);
  const found = await Promise.all(
    Object.entries(REQUIRED).map(async ([name, file]) => {
      const onDev = await newest(file, "dev", "push");
      if (onDev !== undefined || patch === undefined) return refusal(name, sha, onDev);
      return refusal(name, sha, await newest(file, patch, "workflow_dispatch"));
    }),
  );
  return found.filter((reason) => reason !== null);
}

if (import.meta.main) {
  const [, , sha = "", tag = ""] = Bun.argv;
  const { GITHUB_REPOSITORY: repository = "", GITHUB_TOKEN: token = "" } = process.env;
  try {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`"${sha}" is not a full commit sha`);
    if (repository === "" || token === "") throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN must be set");
    const reasons = await refusals(sha, repository, token, tag);
    for (const reason of reasons) console.error(`::error title=Release refused::${reason}`);
    if (reasons.length > 0) process.exit(1);
    console.log(`${Object.keys(REQUIRED).join(" and ")} passed on ${sha}`);
  } catch (error) {
    console.error(`::error title=Release refused::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
