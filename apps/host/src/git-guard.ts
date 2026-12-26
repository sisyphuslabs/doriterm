import { atLeast, filterConfig, type GitVersion, type ScopedEntry } from "./git-config-scopes.ts";
import { existsSync } from "node:fs";
import { GIT_TIMED_OUT, type GitConfigOverride, type GitEnv, type ReadGit } from "./git-run.ts";
import { populatedSubmodules } from "./git-submodules.ts";

/** How a read of one directory runs `git status` so that no program its repositories' own config names starts. */
export interface GitGuard {
  /** The repository's work tree (`rev-parse --show-toplevel`); empty for a directory that is gone. */
  readonly top: string;
  readonly overrides: readonly GitConfigOverride[];
  /** Leave changes inside submodules out (`--ignore-submodules=dirty`): too many to cover, or a git too old to. */
  readonly ignoreSubmodulesDirty: boolean;
  /** `--no-renames`: rename detection is what would need a partial clone's missing blobs. */
  readonly noRenames: boolean;
}

/** The first git whose submodule `status` children keep the parent's `-c` settings (checked against 2.17.1). */
export const SUBMODULE_C_PROPAGATES: GitVersion = [2, 17];
/** `status --no-renames` arrived in git 2.18. */
const NO_RENAMES: GitVersion = [2, 18];
/** GIT_CONFIG_COUNT, the only way to set a key `-c` cannot carry, arrived in git 2.31. */
const CONFIG_COUNT: GitVersion = [2, 31];

const COMMANDS = ["clean", "smudge", "process"] as const;

/** What `git lfs install` (with or without --local, --skip-smudge) writes: fixed verbs of git-lfs found on PATH. */
const GIT_LFS_FORMS: ReadonlySet<string> = new Set([
  "git-lfs clean -- %f",
  "git-lfs smudge -- %f",
  "git-lfs smudge --skip -- %f",
  "git-lfs filter-process",
  "git-lfs filter-process --skip",
]);

const GIT_CRYPT_FORM = /^"?(?:[^"]*[\\/])?git-crypt(?:\.exe)?"? (clean|smudge)$/;

/**
 * The command a repository-scope filter value is run as when it is a known tool's own form: git-lfs's as written, or
 * git-crypt's rewritten to the git-crypt this host finds on its PATH. Anything else is undefined, so it never runs.
 */
export function canonical(value: string, env: GitEnv): string | undefined {
  if (GIT_LFS_FORMS.has(value)) return value;
  const verb = GIT_CRYPT_FORM.exec(value)?.[1];
  if (verb === undefined) return undefined;
  const found = Bun.which("git-crypt", { PATH: env["PATH"] ?? "" });
  return found === null || found.includes('"') ? undefined : `"${found}" ${verb}`;
}

/** `filter.<driver>.<name>` split into its driver (which may hold dots) and name. */
function filterKey(key: string): { readonly driver: string; readonly name: string } | undefined {
  if (!key.startsWith("filter.")) return undefined;
  const last = key.lastIndexOf(".");
  return last <= "filter.".length
    ? undefined
    : { driver: key.slice("filter.".length, last), name: key.slice(last + 1) };
}

/** The overrides that leave every repository-scope filter command canonical, the user's own, or empty. */
export function overridesFor(entries: readonly ScopedEntry[], env: GitEnv): GitConfigOverride[] {
  const own = new Map<string, Map<string, Set<string>>>();
  const users = new Map<string, string>();
  let lfsExtension = false;
  for (const entry of entries) {
    if (!entry.protected && entry.key.startsWith("lfs.extension.")) lfsExtension = true;
    const parsed = filterKey(entry.key);
    if (parsed === undefined) continue;
    if (entry.protected) users.set(entry.key, entry.value);
    else if (["required", ...COMMANDS].includes(parsed.name)) {
      const names = own.get(parsed.driver) ?? new Map<string, Set<string>>();
      names.set(parsed.name, (names.get(parsed.name) ?? new Set()).add(entry.value));
      own.set(parsed.driver, names);
    }
  }
  // An extension git-lfs would run on `clean` is named by the repository: git-lfs itself does not run for it.
  if (lfsExtension) own.set("lfs", new Map(COMMANDS.map((name) => [name, new Set([""])])));
  const overrides: GitConfigOverride[] = [];
  for (const [driver, names] of own) {
    const silenced = lfsExtension && driver === "lfs";
    let emptied = false;
    for (const name of COMMANDS) {
      const values = names.get(name);
      if (values === undefined) continue;
      const key = `filter.${driver}.${name}`;
      // One form for every repository that sets it, or none: which repository set it never decides what runs.
      const forms = new Set([...values].map((value) => canonical(value, env)));
      const [form] = forms.size === 1 ? forms : [undefined];
      const value = silenced ? "" : (form ?? users.get(key) ?? "");
      overrides.push([key, value]);
      emptied ||= value === "";
    }
    if (emptied) overrides.push([`filter.${driver}.required`, "false"]);
  }
  return overrides;
}

const versions = new Map<string, Promise<GitVersion | undefined>>();

/** The git on `env`'s PATH, as `git version` names it; asked once per PATH. */
function gitVersion(read: ReadGit, dir: string, env: GitEnv): Promise<GitVersion | undefined> {
  const path = env["PATH"] ?? "";
  const known = versions.get(path);
  if (known !== undefined) return known;
  const asked = read(dir, ["version"]).then((got) => {
    const found = got !== GIT_TIMED_OUT && got.code === 0 ? /git version (\d+)\.(\d+)/.exec(got.out) : null;
    // An answer that names no version is asked again next time rather than kept.
    if (found === null) versions.delete(path);
    return found === null ? undefined : ([Number(found[1]), Number(found[2])] as const);
  });
  versions.set(path, asked);
  return asked;
}

/**
 * The work tree `dir` is in (`rev-parse --show-toplevel`): empty for a directory that is gone, undefined when git names
 * none for one that exists, and `GIT_TIMED_OUT` when it was too slow.
 */
export async function workTreeOf(dir: string, read: ReadGit): Promise<string | undefined | typeof GIT_TIMED_OUT> {
  const top = await read(dir, ["rev-parse", "--show-toplevel"]);
  if (top === GIT_TIMED_OUT) return top;
  const topDir = top.code === 0 ? top.out.trim() : "";
  return topDir === "" && existsSync(dir) ? undefined : topDir;
}

/**
 * The guard for reading `dir`: overrides for its repository and every populated submodule below it, `GIT_TIMED_OUT`
 * when a read was too slow, or undefined when a read is not safe: the repository's own config or index could not be
 * read, git could not name the work tree of a directory that exists, or no override can reach git (a git too old to
 * carry such a key). A directory that is gone needs no guard: git cannot enter it, so its status fails by itself.
 * `known` is the directory's work tree when the caller has asked `workTreeOf` already.
 */
export async function guardFor(
  dir: string,
  read: ReadGit,
  env: GitEnv,
  known?: string,
): Promise<GitGuard | undefined | typeof GIT_TIMED_OUT> {
  const version = await gitVersion(read, dir, env);
  const noRenames = version === undefined || atLeast(version, NO_RENAMES);
  const topDir = known ?? (await workTreeOf(dir, read));
  if (topDir === GIT_TIMED_OUT || topDir === undefined) return topDir;
  if (topDir === "") return { top: "", overrides: [], ignoreSubmodulesDirty: false, noRenames };
  const submodules = await populatedSubmodules(topDir, read);
  if (submodules === GIT_TIMED_OUT || submodules === undefined) return submodules;
  const entries: ScopedEntry[] = [];
  for (const repo of [topDir, ...submodules.repos]) {
    // oxlint-disable-next-line no-await-in-loop -- each repository's config is read on its own
    const config = await filterConfig(repo, read, version);
    if (config === GIT_TIMED_OUT || config === undefined) return config;
    entries.push(...config);
  }
  const overrides = overridesFor(entries, env);
  if (overrides.some(([key]) => key.includes("=")) && !atLeast(version, CONFIG_COUNT)) return undefined;
  const oldGit = !atLeast(version, SUBMODULE_C_PROPAGATES) && submodules.repos.length > 0;
  return { top: topDir, overrides, ignoreSubmodulesDirty: submodules.capped || oldGit, noRenames };
}
