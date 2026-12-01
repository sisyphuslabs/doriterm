/**
 * Local git for the Changes panel, run through hc's `machine.exec` on the machine that owns the folder (design screen
 * 2, herdr-app `defaults/mods/changes/main.js`). Folder, path and message go in as arguments, never into a shell line.
 */

import { statusOf, type ChangesFile, type ChangesSummary } from "./panels/state.ts";

const NUL = "\u0000";
const PART = `${NUL}--${NUL}`;

/** Enters the folder (a leading ~/ is the machine's home); exit 3: missing, 5: not a repository (git's
 * own fatal errors exit 128, so that code is left to them and the panel shows git's reason). BASE is HEAD, or the
 * empty tree in a repository with no commit yet, so every diff below works before the first commit. */
const ENTER = `f=$1; case "$f" in "~/"*) f="$HOME/\${f#"~/"}";; esac
cd "$f" 2>/dev/null || exit 3
git rev-parse --git-dir >/dev/null 2>&1 || exit 5
BASE=$(git rev-parse -q --verify HEAD 2>/dev/null || echo 4b825dc642cb6eb9a060e54bf8d69288fbee4904)`;

/** Prints the work tree's top folder, status, numstat against BASE, then "lines<TAB>path" for each new file. */
const STATUS_SCRIPT = `${ENTER}
git rev-parse --show-toplevel || exit $?
git status --porcelain=v1 -b -uall -z || exit $?
printf '\\000--\\000'
git diff "$BASE" --numstat -z 2>/dev/null
printf '\\000--\\000'
git ls-files -o --exclude-standard -z | xargs -0 -n1 sh -c 'printf "%s\\t%s\\000" "$(wc -l < "$1" | tr -d " ")" "$1"' sh`;

/** Only a repository-relative path git tracks, or an untracked file git lists, is read; exit 4 for anything else. */
const DIFF_SCRIPT = `${ENTER}
case "$2" in /*|../*|*/../*|..) exit 4;; esac
if git ls-files --error-unmatch -- "$2" >/dev/null 2>&1 || git cat-file -e "$BASE:$2" 2>/dev/null; then git --no-pager diff "$BASE" --no-color -- "$2"
elif [ -n "$(git ls-files -o --exclude-standard -- "$2")" ]; then git --no-pager diff --no-index --no-color -- /dev/null "$2"; [ $? -le 1 ]
else exit 4; fi`;

const COMMIT_SCRIPT = `${ENTER}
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
  5: "not a git repository",
};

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

/** Counts per path. numstat -z rows are "added<TAB>removed<TAB>path" NUL, or for a rename "added<TAB>removed<TAB>" NUL
 * old NUL new; binary counts are "-". A new file is "lines<TAB>path". Paths may hold tabs, so only two are split. */
function counts(numstat: string, fresh: string): Map<string, readonly [number, number]> {
  const out = new Map<string, readonly [number, number]>();
  const fields = numstat.split(NUL);
  for (let at = 0; at < fields.length; at += 1) {
    const row = fields[at] ?? "";
    if (row === "") continue;
    const first = row.indexOf("\t");
    const second = row.indexOf("\t", first + 1);
    const pair = [Number(row.slice(0, first)) || 0, Number(row.slice(first + 1, second)) || 0] as const;
    const path = row.slice(second + 1);
    if (path !== "") out.set(path, pair);
    else {
      out.set(fields[at + 2] ?? "", pair);
      at += 2;
    }
  }
  for (const row of fresh.split(NUL).filter(Boolean)) {
    const tab = row.indexOf("\t");
    out.set(row.slice(tab + 1), [Number(row.slice(0, tab)) || 0, 0]);
  }
  return out;
}

/** The status script's output as the branch and every changed file, in git's order. */
export function parseChanges(out: string): ChangesSummary {
  const top = out.indexOf("\n");
  const root = out.slice(0, top);
  const [status = "", numstat = "", fresh = ""] = out.slice(top + 1).split(PART);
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
  return { ...head, files, root };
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
