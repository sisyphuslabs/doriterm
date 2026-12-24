// box.git writes, as the Changes panel makes them: stage, unstage, discard, commit, check out and
// worktrees. Each goes to hc's own git.* method when the core has it (herdr-core#485), which runs
// git with fixed flags and checks the person's grant for an agent's commit, checkout or worktree
// removal. Without it, the writes that need no grant run git through machine.exec with the same
// discipline as the reads; the ones that do are refused, since only hc can check the grant.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { list, rawOf, text } from "./json.ts";
import type { Rpc } from "./rpc.ts";

/** Runs a script in a folder's work tree with `args` after the folder, as machine-git.ts does. */
export type GitRun = (script: string, args: readonly string[]) => Promise<string>;

export type Discarded = {
  /** A ref keeping what was dropped: `git restore --source=<saved> -- <path>` brings it back. */
  readonly saved: string | null;
};
export type Committed = { readonly sha: string };

export type GitWrites = {
  stage(folder: string, paths: readonly string[]): Promise<void>;
  unstage(folder: string, paths: readonly string[]): Promise<void>;
  discard(folder: string, paths: readonly string[]): Promise<Discarded>;
  /** Needs a core that checks the person's git grant (herdr-core#485); refused without one. */
  commit(
    folder: string,
    options: { readonly message: string; readonly paths?: readonly string[] },
  ): Promise<Committed>;
  /** Needs a core that checks the person's git grant (herdr-core#485); refused without one. */
  checkout(folder: string, branch: string, options?: { readonly create?: boolean }): Promise<void>;
};
export type WorktreeWrites = {
  add(
    folder: string,
    path: string,
    options: { readonly branch: string; readonly create?: boolean },
  ): Promise<void>;
  /** Needs a core that checks the person's git grant (herdr-core#485); refused without one. */
  remove(folder: string, path: string, options?: { readonly force?: boolean }): Promise<void>;
};

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);

const ROOT = `cd "$1" || exit 3
git rev-parse --git-dir >/dev/null || exit 9
cd "$(git rev-parse --show-toplevel)" || exit 3
shift
export GIT_LITERAL_PATHSPECS=1 GIT_TERMINAL_PROMPT=0 LC_ALL=C`;
const STAGE = `${ROOT}\ngit add -A -- "$@"`;
const UNSTAGE = `${ROOT}\ngit reset -q -- "$@" >/dev/null`;
// `refs/stash` belongs to every worktree of the repository and to the person, so it is never used.
// What is dropped becomes a commit (its second parent holds what was staged) under a ref of its own
// before a file changes. `read-tree -m -u` then takes the files from that commit back to HEAD, and
// refuses, changing nothing, when one of them was edited after it was saved.
const DISCARD = `${ROOT}
export GIT_AUTHOR_NAME=doriterm GIT_AUTHOR_EMAIL=doriterm@localhost
export GIT_COMMITTER_NAME=doriterm GIT_COMMITTER_EMAIL=doriterm@localhost
head=$(git rev-parse --verify HEAD) && staged=$(git write-tree) || exit 1
index=$(git rev-parse --git-path "doriterm-discard.$$")
trap 'rm -f "$index"' EXIT
apart() { GIT_INDEX_FILE="$index" git "$@"; }
apart read-tree "$head" && apart add -A -- "$@" && tree=$(apart write-tree) || exit 1
[ "$tree" = "$(git rev-parse "$head^{tree}")" ] && git diff --cached --quiet "$head" -- "$@" && exit 0
staged=$(git commit-tree "$staged" -p "$head" -m "staged before doriterm-discard") || exit 1
saved=$(git commit-tree "$tree" -p "$head" -p "$staged" -m doriterm-discard) || exit 1
ref="refs/doriterm/discarded/$(date -u +%Y%m%dT%H%M%SZ)-$$"
git update-ref "$ref" "$saved" "" && apart read-tree -m -u "$saved" "$head" || exit 1
git reset -q -- "$@" >/dev/null || { echo "the dropped changes are in $ref" >&2; exit 1; }
printf '%s' "$ref"`;
const WORKTREE_ADD = `${ROOT}
git check-ref-format --branch "$2" >/dev/null 2>&1 || exit 6
if [ "$3" = 1 ]; then git worktree add -q -b "$2" "$1"; else git worktree add -q "$1" "$2"; fi`;

const paths = (given: readonly string[]): readonly string[] => {
  if (given.length === 0)
    throw usage("no paths given", "name the files, relative to the work tree");
  for (const path of given) {
    if (path === "" || path.startsWith("/") || path.split("/").includes(".."))
      throw usage(`${path} is not inside the work tree`, "pass paths relative to the work tree");
  }
  return given;
};

const branchName = (branch: string): string => {
  if (branch === "" || branch.startsWith("-"))
    throw usage(`'${branch}' is not a branch name`, "name a branch that does not start with -");
  return branch;
};

const needsHc = (call: string) =>
  new DoritermError(
    "needs_hc",
    `box.git.${call} needs a core that checks the person's git grant (herdr-core with git support)`,
    "ask the person to do it from the Changes panel; agents can still run git in a terminal",
  );

export const gitWrites = (
  rpc: Rpc,
  on: { readonly on?: string },
  caller: string | undefined,
  run: GitRun,
): { readonly git: GitWrites; readonly worktrees: WorktreeWrites } => {
  let methods: Promise<readonly string[]> | undefined;
  const has = async (method: string): Promise<boolean> => {
    methods ??= rpc("rpc.discover").then(
      (reply) => list(rawOf(reply), "methods").flatMap((each) => text(rawOf(each), "name") ?? []),
      (error: unknown) => {
        // The core may be back by the next write.
        methods = undefined;
        throw error;
      },
    );
    return (await methods).includes(method);
  };
  const hc = (method: string, folder: string, params: Readonly<Record<string, unknown>>) =>
    rpc(method, { folder, ...on, ...(caller === undefined ? {} : { caller }), ...params });
  const either = async (
    method: string,
    folder: string,
    params: Readonly<Record<string, unknown>>,
    fallback: () => Promise<unknown>,
  ): Promise<unknown> => ((await has(method)) ? hc(method, folder, params) : fallback());
  const granted = async (
    method: string,
    call: string,
    folder: string,
    params: Readonly<Record<string, unknown>>,
  ): Promise<unknown> => {
    if (!(await has(method))) throw needsHc(call);
    return hc(method, folder, params);
  };
  return {
    git: {
      stage: async (folder, given) => {
        const named = paths(given);
        await either("git.stage", folder, { paths: named }, () => run(STAGE, [folder, ...named]));
      },
      unstage: async (folder, given) => {
        const named = paths(given);
        await either("git.unstage", folder, { paths: named }, () =>
          run(UNSTAGE, [folder, ...named]),
        );
      },
      discard: async (folder, given) => {
        const named = paths(given);
        const done = await either("git.discard", folder, { paths: named }, async () => ({
          saved: (await run(DISCARD, [folder, ...named])) || null,
        }));
        return { saved: text(rawOf(done), "saved") ?? null };
      },
      commit: async (folder, options) => {
        checkOptions(fail, "git.commit", options, ["message", "paths"]);
        const { message, paths: only } = options;
        if (message.trim() === "") throw usage("an empty commit message", "say what changed");
        const done = await granted("git.commit", "commit", folder, {
          message,
          ...(only === undefined ? {} : { paths: paths(only) }),
        });
        return { sha: text(rawOf(done), "sha") ?? "" };
      },
      checkout: async (folder, branch, options = {}) => {
        checkOptions(fail, "git.checkout", options, ["create"]);
        await granted("git.checkout", "checkout", folder, {
          branch: branchName(branch),
          create: options.create === true,
        });
      },
    },
    worktrees: {
      add: async (folder, path, options) => {
        checkOptions(fail, "git.worktrees.add", options, ["branch", "create"]);
        const { branch, create } = options;
        if (path === "" || path.startsWith("-"))
          throw usage(`'${path}' is no worktree path`, "pass a folder path");
        const named = branchName(branch);
        await either(
          "git.worktree.add",
          folder,
          { path, branch: named, create: create === true },
          () => run(WORKTREE_ADD, [folder, path, named, create === true ? "1" : ""]),
        );
      },
      remove: async (folder, path, options = {}) => {
        checkOptions(fail, "git.worktrees.remove", options, ["force"]);
        await granted("git.worktree.remove", "worktrees.remove", folder, {
          path,
          force: options.force === true,
        });
      },
    },
  };
};
