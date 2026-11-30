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
  IN("git worktree list --porcelain"),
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

export function parseWorktrees(out: string): readonly Worktree[] {
  return out
    .split("\n\n")
    .filter((block) => block.startsWith("worktree "))
    .map((block, at) => {
      const lines = block.split("\n");
      const folder = lines[0]?.slice("worktree ".length) ?? "";
      const ref = lines.find((line) => line.startsWith("branch "))?.slice("branch ".length);
      return { folder, branch: ref === undefined ? null : ref.replace(/^refs\/heads\//, ""), main: at === 0 };
    });
}
