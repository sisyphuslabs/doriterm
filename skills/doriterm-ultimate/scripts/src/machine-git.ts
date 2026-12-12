// box.git: local git on the machine that owns a folder, over machine.exec with fixed flags (design
// "Agent control > Git"). The writes are machine-git-write.ts: hc's git.* when the core has it.
import { DoritermError } from "./errors.ts";
import { gitWrites, type GitWrites, type WorktreeWrites } from "./machine-git-write.ts";
import { count, rawOf, text } from "./json.ts";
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
  /** The unified diff of one path against HEAD, as git prints it. */
  diff(folder: string, options: { readonly path: string }): Promise<string>;
  worktrees: WorktreeWrites & { list(folder: string): Promise<readonly Worktree[]> };
};

const IN = (body: string) =>
  `cd "$1" || exit 3\ngit rev-parse --git-dir >/dev/null 2>&1 || exit 128\n${body}`;
const STATUS = IN(`git rev-parse --show-toplevel
git status --porcelain=v1 -b -uall -z
printf '\\000--\\000'
git diff HEAD --numstat -z 2>/dev/null
printf '\\000--\\000'
git ls-files -o --exclude-standard -z | xargs -0 -n1 sh -c 'printf "%s\\t%s\\000" "$(wc -l < "$1" | tr -d " ")" "$1"' sh`);
const DIFF =
  IN(`if git ls-files --error-unmatch -- "$2" >/dev/null 2>&1; then git --no-pager diff HEAD --no-color -- "$2"
elif [ -e "$2" ]; then git --no-pager diff --no-index --no-color -- /dev/null "$2"; [ $? -le 1 ]
else exit 4; fi`);
const WORKTREES = IN("git worktree list --porcelain");
const REFUSED: Readonly<Record<number, readonly ["not_found" | "wrong_state" | "usage", string]>> =
  {
    3: ["not_found", "no such folder"],
    4: ["not_found", "no such file in this repository"],
    6: ["usage", "not a branch name"],
    128: ["wrong_state", "not a git repository"],
  };

export function statusOf(code: string): ChangeStatus {
  if (code === "??") return "?";
  if (code.includes("U") || code === "AA" || code === "DD") return "U";
  if (code.includes("R")) return "R";
  if (code.includes("A")) return "A";
  if (code.includes("D")) return "D";
  return "M";
}

export function parseStatus(out: string): ChangesSummary {
  const cut = out.indexOf("\n");
  const root = out.slice(0, cut);
  const [status = "", numstat = "", fresh = ""] = out.slice(cut + 1).split("\0--\0");
  const lines = new Map<string, readonly [number, number]>();
  for (const row of numstat.split("\0").filter(Boolean)) {
    const [a = "0", r = "0", path = ""] = row.split("\t");
    lines.set(path, [Number(a) || 0, Number(r) || 0]);
  }
  for (const row of fresh.split("\0").filter(Boolean)) {
    const tab = row.indexOf("\t");
    lines.set(row.slice(tab + 1), [Number(row.slice(0, tab)) || 0, 0]);
  }
  let head = { branch: "HEAD", ahead: 0, behind: 0 };
  const files: ChangesFile[] = [];
  const entries = status.split("\0");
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
    if (code === 0) return said("stdout");
    const refused = REFUSED[code ?? -1];
    const why =
      refused?.[1] ?? (said("stderr").trim().split("\n").at(-1) || `exit ${code ?? "by signal"}`);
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
    diff: (folder, { path }) => run(DIFF, [folder, path]),
    worktrees: {
      ...writes.worktrees,
      list: async (folder) => parseWorktrees(await run(WORKTREES, [folder])),
    },
  };
}
