/**
 * Worktrees for the inspector's Worktrees tab (#3209), run through hc's `machine.exec` on the machine that owns the
 * folder like the Changes git calls, with herdr-app's worktree mod as the model (`defaults/mods/worktree/main.js`).
 * Folder, path and branch go in as arguments, never into a shell line. Exit codes 3 and 128 are `GIT_REFUSALS`; a git
 * command that fails exits 1, so its own reason on stderr is what the person reads.
 */

export interface Worktree {
  readonly folder: string;
  /** Null when its HEAD is detached. */
  readonly branch: string | null;
  /** The repository's main checkout, which is listed first and is never removed. */
  readonly main: boolean;
  readonly locked: boolean;
  /** Its folder is gone; `git worktree prune` would drop it. */
  readonly prunable: boolean;
}

/** The checkouts of the repository holding a folder, and the home folder of the machine that lists them. */
export interface WorktreeList {
  readonly home: string;
  readonly trees: readonly Worktree[];
}

/** A worktree's changed files, and its commits ahead and behind its upstream (null when it has none). */
export interface WorktreeState {
  readonly changed: number;
  readonly ahead: number | null;
  readonly behind: number | null;
}

/** Enters the folder (a leading ~/ is the machine's home); exit 3: missing, 128: not a repository. */
const IN = (script: string) => `f=$1; case "$f" in "~/"*) f="$HOME/\${f#"~/"}";; esac
cd "$f" 2>/dev/null || exit 3
git rev-parse --git-dir >/dev/null 2>&1 || exit 128
${script}`;

/** The machine's home, then `git worktree list --porcelain -z`. */
export const worktreesArgv = (folder: string): readonly string[] => [
  "sh",
  "-c",
  IN(`printf '%s\\000' "$HOME"\ngit worktree list --porcelain -z`),
  "sh",
  folder,
];

/**
 * One NUL-ended record per worktree folder, in order: changed files, then behind and ahead of its upstream (`-` without
 * one), tab-separated; `gone` for a folder that is missing.
 */
export const worktreeStatesArgv = (folders: readonly string[]): readonly string[] => [
  "sh",
  "-c",
  `for p in "$@"; do
  cd "$p" 2>/dev/null || { printf 'gone\\000'; continue; }
  n=$(git --no-optional-locks status --porcelain 2>/dev/null | wc -l | tr -d ' ')
  c=$(git rev-list --left-right --count '@{upstream}...HEAD' 2>/dev/null) || c='-\t-'
  printf '%s\\t%s\\000' "$n" "$c"
done`,
  "sh",
  ...folders,
];

/** herdr-app's folder name for a branch: letters, digits, `._-`; a name of symbols only gets a stable hash. */
export function worktreeSlug(branch: string): string {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name !== "") return name;
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Adds a worktree for `branch` in `~/.herdr/worktrees/<repo>/<slug>`, herdr-app's default, so both apps share the
 * checkouts: a branch that exists is checked out, a new one starts from HEAD. Prints the new folder; exit 5, with git's
 * reason, for a name git refuses as a branch.
 */
export const worktreeAddArgv = (folder: string, branch: string): readonly string[] => [
  "sh",
  "-c",
  IN(`git check-ref-format --branch "$2" >/dev/null || exit 5
c=$(git rev-parse --path-format=absolute --git-common-dir) || exit 1
m=\${c%/.git}; n=\${m##*/}
if [ "$n" = .bare ]; then m=\${m%/.bare}; n=\${m##*/}; fi
p="$HOME/.herdr/worktrees/$n/$3"
if git show-ref --verify --quiet "refs/heads/$2"; then git worktree add -q -- "$p" "$2" || exit 1
else git worktree add -q -b "$2" -- "$p" HEAD || exit 1; fi
printf '%s' "$p"`),
  "sh",
  folder,
  branch,
  worktreeSlug(branch),
];

/** Removes a linked worktree; never forced, so git refuses one with changes or a lock. */
export const worktreeRemoveArgv = (folder: string, path: string): readonly string[] => [
  "sh",
  "-c",
  IN('git worktree remove -- "$2" || exit 1'),
  "sh",
  folder,
  path,
];

/**
 * The home folder, then `--porcelain -z`: NUL after each field and an empty field after each worktree, so a path may
 * hold a newline. A bare repository's entry is no checkout and is left out.
 */
export function parseWorktrees(out: string): WorktreeList {
  const [home = "", ...rest] = out.split("\u0000");
  const trees: Worktree[] = [];
  let fields: string[] = [];
  let first = true;
  for (const field of rest) {
    if (field !== "") {
      fields.push(field);
      continue;
    }
    const folder = fields.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    const ref = fields.find((line) => line.startsWith("branch "))?.slice("branch ".length);
    const has = (name: string) => fields.some((line) => line === name || line.startsWith(`${name} `));
    if (folder !== undefined && !has("bare"))
      trees.push({
        folder,
        branch: ref === undefined ? null : ref.replace(/^refs\/heads\//, ""),
        main: first,
        locked: has("locked"),
        prunable: has("prunable"),
      });
    if (folder !== undefined) first = false;
    fields = [];
  }
  return { home, trees };
}

const count = (text: string | undefined): number | null => {
  const value = Number(text);
  return text === undefined || text === "-" || !Number.isInteger(value) ? null : value;
};

/** The records of `worktreeStatesArgv`, in its folders' order; null for a folder that is gone. */
export function parseWorktreeStates(out: string): readonly (WorktreeState | null)[] {
  return out
    .split("\u0000")
    .slice(0, -1)
    .map((record) => {
      if (record === "gone") return null;
      const [changed, behind, ahead] = record.split("\t");
      return { changed: count(changed) ?? 0, ahead: count(ahead), behind: count(behind) };
    });
}
