/** Worktrees for the inspector's Worktrees tab, run through hc's `machine.exec` like the Changes git calls. */

export interface Worktree {
  readonly folder: string;
  readonly branch: string | null;
  readonly main: boolean;
}

const IN = (script: string) => `cd "$1" || exit 3\n${script}`;

export const worktreesArgv = (folder: string): readonly string[] => [
  "sh",
  "-c",
  IN("git worktree list --porcelain -z"),
  "sh",
  folder,
];

export const worktreeAddArgv = (folder: string, path: string, branch: string): readonly string[] => [
  "sh",
  "-c",
  IN('git worktree add -q -b "$3" -- "$2"'),
  "sh",
  folder,
  path,
  branch,
];

export const worktreeRemoveArgv = (folder: string, path: string): readonly string[] => [
  "sh",
  "-c",
  IN('git worktree remove -- "$2"'),
  "sh",
  folder,
  path,
];

/** `--porcelain -z`: NUL after each field and an empty field after each worktree, so a path may hold a newline. */
export function parseWorktrees(out: string): readonly Worktree[] {
  const trees: Worktree[] = [];
  let fields: string[] = [];
  for (const field of out.split("\u0000")) {
    if (field !== "") {
      fields.push(field);
      continue;
    }
    const folder = fields.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    const ref = fields.find((line) => line.startsWith("branch "))?.slice("branch ".length);
    if (folder !== undefined)
      trees.push({
        folder,
        branch: ref === undefined ? null : ref.replace(/^refs\/heads\//, ""),
        main: trees.length === 0,
      });
    fields = [];
  }
  return trees;
}
