#!/usr/bin/env bun
/**
 * Refuses a release whose commit has not passed CI and From zero: both must have a completed, successful run for a dev
 * push of that very commit, and every job of it must have passed, since a run whose jobs were skipped is a success too.
 * v0.1.130 was tagged on its version bump's merge while only the commit before it was green.
 *
 * A patch release (one fix on top of the last tag) is never a commit of dev. For it, both workflows must have passed on
 * that very commit as runs started by hand on the branch named after its tag, release/vX.Y.Z (docs/releasing.md). Such a
 * run never replaces one of dev: a commit that failed there stays refused.
 *
 * The commit must also hold the last release, so what shipped from a release branch is never missing from a later one. The
 * highest version tag other than its own names it: a release that is tagged and not published yet counts too.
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
  const read = async <T>(path: string): Promise<T> => {
    const url = `https://api.github.com/repos/${repository}/${path}`;
    const response = await get(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    });
    if (!response.ok) throw new Error(`${url} -> ${response.status}`);
    return (await response.json()) as T;
  };
  const newest = async (file: string, branch: string, event: string): Promise<Run | undefined> => {
    const query = new URLSearchParams({ head_sha: sha, branch, event, per_page: "1" });
    return (await read<{ workflow_runs: Run[] }>(`actions/workflows/${file}/runs?${query.toString()}`))
      .workflow_runs[0];
  };
  /** Why this run does not clear the commit: its own end, or a job of it that did not pass. */
  const reasonOf = async (name: string, run: Run | undefined): Promise<string | null> => {
    const reason = refusal(name, sha, run);
    if (run === undefined || reason !== null) return reason;
    const { total_count: total, jobs } = await read<{ total_count: number; jobs: { conclusion: string | null }[] }>(
      `actions/runs/${run.id}/jobs?per_page=100`,
    );
    const passed = jobs.filter(({ conclusion }) => conclusion === "success").length;
    return total > 0 && passed === total ? null : `${name} run ${run.id}: only ${passed} of ${total} jobs passed`;
  };
  const patch = patchBranch(tag);
  const found = await Promise.all(
    Object.entries(REQUIRED).map(async ([name, file]) => {
      const onDev = await newest(file, "dev", "push");
      if (onDev !== undefined || patch === undefined) return reasonOf(name, onDev);
      return reasonOf(name, await newest(file, patch, "workflow_dispatch"));
    }),
  );
  const versions = (await read<{ ref: string }[]>("git/matching-refs/tags/v"))
    .map(({ ref }) => ref.slice("refs/tags/".length))
    .filter((name) => name !== tag && patchBranch(name) !== undefined);
  const last = versions.toSorted((a, b) => Bun.semver.order(a.slice(1), b.slice(1))).at(-1);
  if (last === undefined) throw new Error("no version tag to compare with");
  const { behind_by: missing } = await read<{ behind_by: number }>(`compare/${last}...${sha}`);
  return [...found, missing === 0 ? null : `${sha} does not hold ${last}: merge that tag first`].filter(
    (reason) => reason !== null,
  );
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
