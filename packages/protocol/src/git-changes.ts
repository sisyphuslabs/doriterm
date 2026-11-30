/**
 * Local git for the Changes panel, run through hc's `machine.exec` on the machine that owns the folder (design screen
 * 2, herdr-app `defaults/mods/changes/main.js`). Folder, path and message go in as arguments, never into a shell line.
 */

const NUL = "\u0000";
const PART = `${NUL}--${NUL}`;

/** Exit 3: the folder is missing. Prints status, then numstat against HEAD, then "lines<TAB>path" for each new file. */
const STATUS_SCRIPT = `cd "$1" || exit 3
git status --porcelain=v1 -b -uall -z || exit $?
printf '\\000--\\000'
git diff HEAD --numstat -z 2>/dev/null
printf '\\000--\\000'
git ls-files -o --exclude-standard -z | xargs -0 -n1 sh -c 'printf "%s\\t%s\\000" "$(wc -l < "$1" | tr -d " ")" "$1"' sh`;

const DIFF_SCRIPT = `cd "$1" || exit 3
git rev-parse --git-dir >/dev/null 2>&1 || exit 128
[ -e "$2" ] || git ls-files --error-unmatch -- "$2" >/dev/null 2>&1 || git cat-file -e HEAD:"$2" 2>/dev/null || exit 4
if git ls-files --error-unmatch -- "$2" >/dev/null 2>&1; then git diff HEAD --no-color -- "$2"
else git diff --no-index --no-color -- /dev/null "$2"; [ $? -le 1 ]; fi`;

const COMMIT_SCRIPT = `cd "$1" || exit 3
git add -A && git commit -q -m "$2"`;

export const statusArgv = (folder: string): readonly string[] => ["sh", "-c", STATUS_SCRIPT, "sh", folder];
export const diffArgv = (folder: string, path: string): readonly string[] => [
  "sh",
  "-c",
  DIFF_SCRIPT,
  "sh",
  folder,
  path,
];
export const commitArgv = (folder: string, message: string): readonly string[] => [
  "sh",
  "-c",
  COMMIT_SCRIPT,
  "sh",
  folder,
  message,
];

export const GIT_REFUSALS: Readonly<Record<number, string>> = {
  3: "no such folder",
  4: "no such file in this repository",
  128: "not a git repository",
};

/** Shapes of the panel contract (CONTRACT.md section 3); they move to `panels/props.ts` when C1 lands. */
export type ChangeStatus = "M" | "A" | "D" | "R" | "U" | "?";

export interface ChangesFile {
  readonly path: string;
  readonly status: ChangeStatus;
  readonly added: number;
  readonly removed: number;
}

export interface ChangesSummary {
  readonly branch: string;
  readonly ahead: number;
  readonly behind: number;
  readonly files: readonly ChangesFile[];
}

function statusOf(code: string): ChangeStatus {
  if (code === "??") return "?";
  if (code.includes("U") || code === "AA" || code === "DD") return "U";
  if (code.includes("R")) return "R";
  if (code.includes("A")) return "A";
  if (code.includes("D")) return "D";
  return "M";
}

function branchLine(line: string): Pick<ChangesSummary, "branch" | "ahead" | "behind"> {
  const head = line.slice(3);
  const name = head.startsWith("No commits yet on ") ? head.slice(18) : head.split("...")[0]?.split(" ")[0];
  const count = (word: string) => Number(new RegExp(`${word} (\\d+)`).exec(head)?.[1] ?? 0);
  return {
    branch: name ?? "HEAD",
    ahead: count("ahead"),
    behind: count("behind"),
  };
}

/** Counts per path: numstat's "added<TAB>removed<TAB>path" (binary counts are "-"), or "lines<TAB>path" for a new file. */
function counts(numstat: string, fresh: string): Map<string, readonly [number, number]> {
  const out = new Map<string, readonly [number, number]>();
  for (const row of numstat.split(NUL).filter(Boolean)) {
    const [added = "0", removed = "0", path = ""] = row.split("\t");
    out.set(path, [Number(added) || 0, Number(removed) || 0]);
  }
  for (const row of fresh.split(NUL).filter(Boolean)) {
    const tab = row.indexOf("\t");
    out.set(row.slice(tab + 1), [Number(row.slice(0, tab)) || 0, 0]);
  }
  return out;
}

/** The status script's output as the branch and every changed file, in git's order. */
export function parseChanges(out: string): ChangesSummary {
  const [status = "", numstat = "", fresh = ""] = out.split(PART);
  const entries = status.split(NUL);
  let head: Pick<ChangesSummary, "branch" | "ahead" | "behind"> = { branch: "HEAD", ahead: 0, behind: 0 };
  const lines = counts(numstat, fresh);
  const files: ChangesFile[] = [];
  for (let at = 0; at < entries.length; at += 1) {
    const entry = entries[at] ?? "";
    if (entry === "") continue;
    if (entry.startsWith("## ")) {
      head = branchLine(entry);
      continue;
    }
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (code.includes("R") || code.includes("C")) at += 1; // the next entry is the old path
    const [added, removed] = lines.get(path) ?? [0, 0];
    files.push({ path, status: statusOf(code), added, removed });
  }
  return { ...head, files };
}

export type DiffLine =
  | { readonly kind: "context"; readonly old: number; readonly new: number; readonly text: string }
  | { readonly kind: "removed"; readonly old: number; readonly new: null; readonly text: string }
  | { readonly kind: "added"; readonly old: null; readonly new: number; readonly text: string }
  | { readonly kind: "gap"; readonly old: null; readonly new: null; readonly text: string };

/** A unified diff of one file as numbered lines; each hunk after the first starts with a gap line. */
export function parseDiff(out: string): readonly DiffLine[] {
  const lines: DiffLine[] = [];
  let old = 0;
  let now = 0;
  let inHunk = false;
  for (const raw of out.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk !== null) {
      if (inHunk) lines.push({ kind: "gap", old: null, new: null, text: hunk[3]?.trim() ?? "" });
      old = Number(hunk[1]);
      now = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || raw.startsWith("\\")) continue;
    const text = raw.slice(1);
    if (raw.startsWith("+")) lines.push({ kind: "added", old: null, new: now++, text });
    else if (raw.startsWith("-")) lines.push({ kind: "removed", old: old++, new: null, text });
    else if (raw.startsWith(" ")) lines.push({ kind: "context", old: old++, new: now++, text });
  }
  return lines;
}
