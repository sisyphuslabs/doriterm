/**
 * The change marks a file tree shows beside each name (M, A, D, R, ?), read with one `machine.exec` of git on the
 * machine that owns the folder, as herdr-app's changes mod reads status (design, screen 1).
 */

/** Prints the repository's top folder, a NUL, then `git status --porcelain=v1 -z`; exit 5 when the folder is not in one. */
export const MARKS_SCRIPT = `case "$1" in "~/"*) set -- "$HOME/\${1#"~/"}";; "~") set -- "$HOME";; esac; top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || exit 5; printf '%s\\0' "$top"; git -C "$top" status --porcelain=v1 -z --untracked-files=all`;

export const gitMarksArgv = (folder: string): readonly string[] => ["sh", "-c", MARKS_SCRIPT, "sh", folder];

export const NOT_A_REPO = 5;

export type ChangeMark = "M" | "A" | "D" | "R" | "U" | "?";

export interface GitMarks {
  /** The repository's top folder, as the machine spells it. */
  readonly top: string;
  /** Each changed path, relative to `top`, and its mark. */
  readonly marks: ReadonlyMap<string, ChangeMark>;
}

const markOf = (xy: string): ChangeMark => {
  if (xy === "??") return "?";
  if (xy.includes("U") || xy === "AA" || xy === "DD") return "U";
  if (xy.includes("R")) return "R";
  if (xy.includes("D")) return "D";
  if (xy.includes("A")) return "A";
  return "M";
};

export function parseGitMarks(out: Uint8Array): GitMarks {
  const [top = "", ...records] = new TextDecoder().decode(out).split("\0");
  const marks = new Map<string, ChangeMark>();
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i] ?? "";
    if (record.length < 4) continue;
    const mark = markOf(record.slice(0, 2));
    marks.set(record.slice(3), mark);
    if (mark === "R") i += 1;
  }
  return { top, marks };
}

/**
 * The mark a tree row shows for `path` (relative to `top`): its own, or for a folder "M" when anything under it changed,
 * so a collapsed folder still says its contents moved.
 */
export function markAt(marks: GitMarks, path: string, folder: boolean): ChangeMark | undefined {
  const own = marks.marks.get(path);
  if (own !== undefined || !folder) return own;
  const prefix = path === "" ? "" : `${path}/`;
  for (const changed of marks.marks.keys()) if (changed.startsWith(prefix)) return "M";
  return undefined;
}
