// box.git: local git on the machine that owns a folder, over machine.exec with fixed flags (design
// "Agent control > Git"). The writes are machine-git-write.ts: hc's git.* when the core has it.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { gitWrites, type GitWrites, type WorktreeWrites } from "./machine-git-write.ts";
import { count, flag, rawOf, text } from "./json.ts";
import type { Rpc } from "./rpc.ts";

export type ChangeStatus = "M" | "A" | "D" | "R" | "U" | "?";
export type ChangesFile = {
  readonly path: string;
  readonly status: ChangeStatus;
  readonly added: number;
  readonly removed: number;
};
export type ChangesSummary = {
  readonly branch: string;
  readonly ahead: number;
  readonly behind: number;
  readonly root: string;
  readonly files: readonly ChangesFile[];
};
export type Worktree = {
  readonly folder: string;
  readonly branch: string | null;
  readonly main: boolean;
};

export type Git = GitWrites & {
  status(folder: string): Promise<ChangesSummary>;
  /** The unified diff against HEAD of one path as `status` gives it, relative to the root. */
  diff(folder: string, options: { readonly path: string }): Promise<string>;
  worktrees: WorktreeWrites & { list(folder: string): Promise<readonly Worktree[]> };
};

const NO_REPO = 9;
const IN = (body: string) =>
  `cd "$1" || exit 3\ngit rev-parse --git-dir >/dev/null || exit ${NO_REPO}\n${body}`;
// From the root, where every path of a status is relative to; before the first commit, against nothing.
const AT_ROOT = (body: string) =>
  IN(`cd "$(git rev-parse --show-toplevel)" || exit ${NO_REPO}
export GIT_LITERAL_PATHSPECS=1
base=$(git rev-parse -q --verify HEAD) || base=$(git hash-object -t tree /dev/null)
${body}`);
const STATUS = AT_ROOT(`pwd -P
git status --porcelain=v1 -b -uall -z || exit
printf '\\000--\\000'
git diff "$base" --numstat -z || exit
printf '\\000--\\000'
git ls-files -o --exclude-standard -z | LC_ALL=C xargs -0 grep -acH --null '' -- 2>/dev/null
exit 0`);
const DIFF =
  AT_ROOT(`if git ls-files --error-unmatch -- "$2" >/dev/null 2>&1 || git cat-file -e "$base:$2" 2>/dev/null
then git --no-pager diff "$base" --no-ext-diff --no-color -- "$2"
elif [ -e "$2" ]; then git --no-pager diff --no-index --no-ext-diff --no-color -- /dev/null "$2"; [ $? -le 1 ]
else exit 4; fi`);
const WORKTREES = IN("git worktree list --porcelain");
const REFUSED: Readonly<Record<number, readonly ["not_found" | "wrong_state" | "usage", string]>> =
  {
    3: ["not_found", "no such folder"],
    4: ["not_found", "no such file in this repository; a path is relative to its root"],
    6: ["usage", "not a branch name"],
    [NO_REPO]: ["wrong_state", "not a git repository"],
  };

export function statusOf(code: string): ChangeStatus {
  if (code === "??") return "?";
  if (code.includes("U") || code === "AA" || code === "DD") return "U";
  if (code.includes("R")) return "R";
  if (code.includes("A")) return "A";
  if (code.includes("D")) return "D";
  return "M";
}

/** Lines added and removed per path, from `git diff --numstat -z`; a rename names both its paths. */
const changedLines = (numstat: string): ReadonlyMap<string, readonly [number, number]> => {
  const lines = new Map<string, readonly [number, number]>();
  const fields = numstat.split("\0");
  for (let at = 0; at < fields.length; at += 1) {
    const [added = "", removed = "", path = ""] = (fields[at] ?? "").split("\t");
    const renamed = path === "" && added !== "";
    if (renamed) at += 2;
    lines.set(renamed ? (fields[at] ?? "") : path, [Number(added) || 0, Number(removed) || 0]);
  }
  return lines;
};

/**
 * Lines per untracked file, from the rows `grep -c` prints; one it could not read has no row. GNU's
 * grep ends the path with a NUL. macOS's writes a colon even so, and a line end in a path then looks
 * like the end of a row: such a path is looked for whole.
 */
const countedLines = (
  counts: string,
  paths: readonly string[],
): ReadonlyMap<string, readonly [number, number]> => {
  const row = counts.includes("\0") ? /([^\0]+)\0(\d+)\n/g : /(.+):(\d+)\n/g;
  const lines = new Map(
    [...counts.matchAll(row)].map(([, path = "", said]) => [path, [Number(said), 0] as const]),
  );
  for (const path of paths) {
    if (!path.includes("\n") || lines.has(path)) continue;
    const at = `\n${counts}`.indexOf(`\n${path}:`);
    if (at >= 0) lines.set(path, [Number.parseInt(counts.slice(at + path.length + 1), 10), 0]);
  }
  return lines;
};

export function parseStatus(out: string): ChangesSummary {
  const cut = out.indexOf("\n");
  const root = out.slice(0, cut);
  const [status = "", numstat = "", counts = ""] = out.slice(cut + 1).split("\0--\0");
  const entries = status.split("\0");
  const fresh = entries.filter((entry) => entry.startsWith("?? ")).map((entry) => entry.slice(3));
  const lines = new Map([...countedLines(counts, fresh), ...changedLines(numstat)]);
  let head = { branch: "HEAD", ahead: 0, behind: 0 };
  const files: ChangesFile[] = [];
  for (let at = 0; at < entries.length; at += 1) {
    const entry = entries[at] ?? "";
    if (entry === "") continue;
    if (entry.startsWith("## ")) {
      const line = entry.slice(3);
      const name = line.startsWith("No commits yet on ")
        ? line.slice(18)
        : (line.split("...")[0]?.split(" ")[0] ?? "HEAD");
      const n = (word: string) => Number(new RegExp(`${word} (\\d+)`).exec(line)?.[1] ?? 0);
      head = { branch: name, ahead: n("ahead"), behind: n("behind") };
      continue;
    }
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (code.includes("R") || code.includes("C")) at += 1;
    const [added, removed] = lines.get(path) ?? [0, 0];
    files.push({ path, status: statusOf(code), added, removed });
  }
  return { ...head, root, files };
}

export function parseWorktrees(out: string): readonly Worktree[] {
  return out
    .split("\n\n")
    .filter((block) => block.startsWith("worktree "))
    .map((block, at) => {
      const lines = block.split("\n");
      const ref = lines.find((line) => line.startsWith("branch "))?.slice(7);
      return {
        folder: lines[0]?.slice(9) ?? "",
        branch: ref === undefined ? null : ref.replace(/^refs\/heads\//, ""),
        main: at === 0,
      };
    });
}

export function gitCalls(rpc: Rpc, on: { readonly on?: string }, caller?: string): Git {
  const run = async (script: string, args: readonly string[]): Promise<string> => {
    const raw = rawOf(
      await rpc("machine.exec", { argv: ["sh", "-c", script, "sh", ...args], ...on }),
    );
    const code = count(raw, "code");
    const said = (key: string) => Buffer.from(text(raw, key) ?? "", "base64").toString();
    if (flag(raw, "truncated")) {
      throw new DoritermError(
        "too_large",
        `git in ${args[0] ?? "?"}: the answer is larger than one reply carries`,
        "run git in a terminal there, or write its output to a file and read that",
      );
    }
    if (code === 0) return said("stdout");
    const refused = REFUSED[code ?? -1];
    const lines = said("stderr").trim().split("\n");
    const fatal = lines.find((line) => /^(fatal|error): /.test(line));
    const why = fatal ?? refused?.[1] ?? (lines.at(-1) || `exit ${code ?? "by signal"}`);
    throw new DoritermError(
      "git_refused",
      `git in ${args[0] ?? "?"}: ${why}`,
      "check the folder and path",
      refused?.[0] ?? "failed",
    );
  };
  const writes = gitWrites(rpc, on, caller, run);
  return {
    ...writes.git,
    status: async (folder) => parseStatus(await run(STATUS, [folder])),
    diff: async (folder, options) => {
      checkOptions(fail, "git.diff", options, ["path"]);
      return run(DIFF, [folder, options.path]);
    },
    worktrees: {
      ...writes.worktrees,
      list: async (folder) => parseWorktrees(await run(WORKTREES, [folder])),
    },
  };
}
