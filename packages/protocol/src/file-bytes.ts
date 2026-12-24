/**
 * Reading a file's bytes on any machine through hc's `machine.exec`, with no program beyond POSIX sh, stat, tail and
 * head: the host's MCP `file_read_bytes` and the web app's viewer panes run the same script (#3091).
 */

/** `st PATH` prints "type<TAB>size<TAB>mtime" on GNU (stat -c) and BSD or macOS (stat -f) alike, without following links. */
export const STAT_FN = `st() { l=; [ "$1" = -L ] && { l=-L; shift; }; if stat -c %s / >/dev/null 2>&1; then stat $l -c '%F\t%s\t%Y' -- "$1"; else stat $l -f '%HT\t%z\t%m' -- "$1"; fi; }`;

const PROLOGUE = `${STAT_FN}; export LC_ALL=C;`;
const HOME_ARG = ` case "$1" in "~/"*) set -- "$HOME/\${1#"~/"}" "$2" "$3";; esac;`;
/** Reads `$1` from byte `$2` for `$3` bytes, the path already a full one. */
const BYTES_BODY = ` info=$(st -L "$1" 2>&1) || { case "$info" in *"No such file or directory") exit 3;; *) printf '%s\\n' "$info" >&2; exit 5;; esac; }; [ -f "$1" ] || exit 4; [ -r "$1" ] || { printf 'Permission denied\\n' >&2; exit 5; }; printf '%s\\n' "$info"; tail -c +$(($2 + 1)) -- "$1" | head -c $3`;

/** A leading ~/ is the machine's home. Exit 3: no such file; exit 4: not a regular file. Prints the stat line, a newline, then the bytes asked for. */
export const BYTES_SCRIPT = `${PROLOGUE}${HOME_ARG}${BYTES_BODY}`;

/** The exit a contained read gives when the file's physical path is outside its root. */
export const OUTSIDE_ROOT_EXIT = 6;

/** Where a contained read may reach: a folder the opener named, or the project of the file it serves. */
export type ReadRoot =
  { readonly kind: "folder"; readonly folder: string } | { readonly kind: "project"; readonly file: string };

/**
 * `BYTES_SCRIPT` for a file that must lie inside a root, both resolved on the machine to physical paths (`~/`, `..`,
 * folder links and up to 16 links on the file itself). A project root is the nearest folder at or above the file's, below
 * the home folder, whose `.git` is a file (a worktree or submodule) or holds a `HEAD`: an empty `.git` folder is no
 * repository. With none, it is the first folder under home (or under `/`, never reaching into home) that holds the file,
 * or the file's own folder when the machine's home is unset or does not resolve below `/`. Outside the root it exits 6
 * and prints nothing.
 */
export const CONTAINED_BYTES_SCRIPT = `${PROLOGUE}
home() { case "$1" in "~/"*) printf '%s' "$HOME/\${1#"~/"}";; *) printf '%s' "$1";; esac; }
phys() { (CDPATH= cd -P -- "$1" 2>/dev/null && pwd -P); }
mode=$1; a=$(home "$2"); p=$(home "$3"); off=$4; len=$5; outside=0
if [ "$mode" = project ]; then
  r=$(phys "$(dirname -- "$a")") || exit 3; h=; [ -n "\${HOME:-}" ] && h=$(phys "$HOME") || h=; [ "$h" = / ] && h=
  c=$r; top=$r; found=0
  while [ "$c" != / ] && [ "$c" != "$h" ]; do { [ -f "$c/.git" ] || [ -e "$c/.git/HEAD" ]; } && { r=$c; found=1; break; }; top=$c; c=$(dirname -- "$c"); done
  if [ "$found" = 0 ] && [ -n "$h" ]; then r=$top; [ "$c" = "$h" ] || outside=1; fi
else r=$(phys "$a") || exit ${OUTSIDE_ROOT_EXIT}; fi
t=$p; n=0
while [ -L "$t" ] && [ $n -lt 16 ]; do l=$(readlink -- "$t") || exit 5; case "$l" in /*) t=$l;; *) t=$(dirname -- "$t")/$l;; esac; n=$((n + 1)); done
[ -L "$t" ] && exit ${OUTSIDE_ROOT_EXIT}
d=$(phys "$(dirname -- "$t")") || exit 3; t="\${d%/}/$(basename -- "$t")"
case "$t" in "\${r%/}"/*) ;; *) exit ${OUTSIDE_ROOT_EXIT};; esac
[ "$outside" = 1 ] && case "$t" in "$h"/*) exit ${OUTSIDE_ROOT_EXIT};; esac
set -- "$t" "$off" "$len";${BYTES_BODY}`;

/** The argv that reads `length` bytes of `path` from `offset`; paths go in as arguments, never into a shell line. */
export const fileBytesArgv = (path: string, offset: number, length: number): readonly string[] => [
  "sh",
  "-c",
  BYTES_SCRIPT,
  "sh",
  path,
  String(offset),
  String(length),
];

/** The argv that reads `length` bytes of `path` from `offset` only when it lies inside `root`. */
export const containedBytesArgv = (root: ReadRoot, path: string, offset: number, length: number): readonly string[] => [
  "sh",
  "-c",
  CONTAINED_BYTES_SCRIPT,
  "sh",
  root.kind,
  root.kind === "folder" ? root.folder : root.file,
  path,
  String(offset),
  String(length),
];

export const FILE_REFUSALS: Readonly<Record<number, string>> = { 3: "no such file or folder", 4: "not a file" };

const TYPES: Readonly<Record<string, string>> = { directory: "dir", "symbolic link": "link" };

export interface StatLine {
  readonly type: string;
  readonly size: number;
  readonly mtime: number;
}

export function statLine(line: string): StatLine {
  const [kind = "", size = "0", mtime = "0"] = line.split("\t");
  const lower = kind.toLowerCase();
  return {
    type: lower.includes("regular") ? "file" : (TYPES[lower] ?? "other"),
    size: Number(size),
    mtime: Number(mtime),
  };
}

/** The script's output split into the file's stat and the bytes read. */
export function parseFileBytes(out: Uint8Array): StatLine & { readonly data: Uint8Array } {
  const cut = out.indexOf(10);
  const head = new TextDecoder().decode(out.subarray(0, cut === -1 ? out.length : cut));
  return { ...statLine(head), data: cut === -1 ? new Uint8Array() : out.subarray(cut + 1) };
}
