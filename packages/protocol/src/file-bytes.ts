/**
 * Reading a file's bytes on any machine through hc's `machine.exec`, with no program beyond POSIX sh, stat, tail and
 * head: the host's MCP `file_read_bytes` and the web app's viewer panes run the same script (#3091).
 */

/** `st PATH` prints "type<TAB>size<TAB>mtime" on GNU (stat -c) and BSD or macOS (stat -f) alike, without following links. */
export const STAT_FN = `st() { l=; [ "$1" = -L ] && { l=-L; shift; }; if stat -c %s / >/dev/null 2>&1; then stat $l -c '%F\t%s\t%Y' -- "$1"; else stat $l -f '%HT\t%z\t%m' -- "$1"; fi; }`;

/** A leading ~/ is the machine's home. Exit 3: no such file; exit 4: not a regular file. Prints the stat line, a newline, then the bytes asked for. */
export const BYTES_SCRIPT = `${STAT_FN}; export LC_ALL=C; case "$1" in "~/"*) set -- "$HOME/\${1#"~/"}" "$2" "$3";; esac; info=$(st -L "$1" 2>&1) || { case "$info" in *"No such file or directory") exit 3;; *) printf '%s\\n' "$info" >&2; exit 5;; esac; }; [ -f "$1" ] || exit 4; [ -r "$1" ] || { printf 'Permission denied\\n' >&2; exit 5; }; printf '%s\\n' "$info"; tail -c +$(($2 + 1)) -- "$1" | head -c $3`;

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
