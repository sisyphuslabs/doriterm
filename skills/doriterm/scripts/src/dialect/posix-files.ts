// `files.list` and `files.delete` of the unified dialect (#24, section 4) for a handle whose machine
// has no call for them: one POSIX sh script each, run with the path as `$1`, so no path is ever
// parsed by a shell. Linux and macOS give the same answer.
import type { Fail } from "./kinds.ts";

export type FileEntry = {
  readonly name: string;
  readonly kind: "file" | "dir" | "link" | "other";
  readonly bytes: number;
};

const MISSING = 3;
const NOT_DIR = 4;
const IS_DIR = 5;

// One stat for many entries. A record is the mode in hex, the size, `.` and the name, each ended by a
// slash, which no name holds. GNU's options come first; BSD's stat refuses them before it prints
// anything. An entry that goes while it is listed is left out.
export const LIST_SCRIPT = [
  `[ -e "$1" ] || [ -L "$1" ] || exit ${MISSING}`,
  `[ -d "$1" ] || exit ${NOT_DIR}`,
  'cd -- "$1" || exit 1',
  "export LC_ALL=C; exec 3>&1",
  'list() { said=$(find . -mindepth 1 -maxdepth 1 -exec stat "$@" {} + 2>&1 >&3); }',
  "list -c %f/%s/%n/ && exit 0",
  'case $said in *"illegal option"*) list -f %Xp/%z/%N/ && exit 0 ;; esac',
  "said=$(printf '%s\\n' \"$said\" | grep -v 'No such file or directory$') || exit 0",
  "printf '%s\\n' \"$said\" >&2; exit 1",
].join("\n");

export const DELETE_SCRIPT = [
  `[ -e "$1" ] || [ -L "$1" ] || exit ${MISSING}`,
  `if [ -d "$1" ] && [ ! -L "$1" ]; then [ "$2" = r ] || exit ${IS_DIR}; rm -rf -- "$1"; else rm -f -- "$1"; fi`,
].join("\n");

// One state of a file told from another: its size, device, inode and last change. Nothing where stat is
// missing, and nothing for a size of 0: a file the kernel makes as it is read (/proc/self/limits) says
// 0 whatever it holds, and its inode and time are those of the process that asks.
const STAMP =
  '{ stat -L -c "%s %d %i %y" -- "$1" || stat -L -f "%z %d %i %Fm" -- "$1"; } 2>/dev/null | sed "/^0 /d"';

// `files.readBytes`: the size and the stamp first, then the bytes from `$2` (1-based) on, at most
// `$3` of them, so each range fits one exec reply; the stamp after a range comes on stderr.
export const STATE_SCRIPT = [`[ -e "$1" ] || exit ${MISSING}`, 'wc -c < "$1" || exit', STAMP].join(
  "\n",
);
export const RANGE_SCRIPT = `tail -c +"$2" -- "$1" | head -c "$3" || exit\n{ ${STAMP}; } >&2`;

export const fileKind = (mode: number): FileEntry["kind"] => {
  const type = mode & 0xf000;
  if (type === 0x8000) return "file";
  if (type === 0x4000) return "dir";
  return type === 0xa000 ? "link" : "other";
};

export type Ran = {
  readonly exitCode: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
};

const LOOK = "files.list(folder) shows what is in its folder";

const failed = (fail: Fail, path: string, ran: Ran, recursive: boolean): Error => {
  if (ran.exitCode === MISSING) {
    return fail("not_found", "not_found", `no such path: ${path}`, LOOK);
  }
  if (ran.exitCode === NOT_DIR) {
    return fail("usage", "not_a_dir", `${path} is not a folder`, "files.read(path) reads a file");
  }
  if (ran.exitCode === IS_DIR && !recursive) {
    return fail("usage", "is_a_dir", `${path} is a folder`, "pass { recursive: true }");
  }
  const said = ran.stderr.trim().split("\n").at(-1) ?? "";
  return fail(
    "failed",
    "files_failed",
    `${path}: ${said || `exit ${ran.exitCode ?? "by signal"}`}`,
    `the message is what the machine said; ${LOOK}`,
  );
};

export type StatRow = { readonly name: string; readonly mode: number; readonly size: number };

/** The rows LIST_SCRIPT printed; a last one the reply cut is left out. */
export const statRows = (stdout: string): readonly StatRow[] => {
  const fields = stdout.split("/");
  const rows: StatRow[] = [];
  for (let at = 0; at + 4 < fields.length; at += 4) {
    const [mode = "", size = "", , name = ""] = fields.slice(at, at + 4);
    rows.push({ name, mode: Number.parseInt(mode, 16), size: Number(size) });
  }
  return rows;
};

export const entriesOf = (
  fail: Fail,
  path: string,
  ran: Ran & { readonly truncated: boolean },
): readonly FileEntry[] => {
  if (ran.exitCode !== 0) throw failed(fail, path, ran, false);
  if (ran.truncated) {
    throw fail(
      "too_large",
      "listing_too_large",
      `${path} holds more entries than one reply carries`,
      "files.glob(pattern) finds some of them",
    );
  }
  const entries = statRows(ran.stdout).map(({ name, mode, size }): FileEntry => {
    const kind = fileKind(mode);
    return { name, kind, bytes: kind === "file" ? size : 0 };
  });
  return entries.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
};

export type FileState = { readonly size: number; readonly stamp: string };

export const stateOf = (fail: Fail, path: string, ran: Ran): FileState => {
  if (ran.exitCode !== 0) throw failed(fail, path, ran, false);
  const [size = "", stamp = ""] = ran.stdout.trim().split("\n");
  return { size: Number(size), stamp };
};

/** The stamp a range's reply ends its stderr with. */
export const stampAfter = (stderr: string): string => stderr.trim().split("\n").at(-1) ?? "";

export const deleted = (fail: Fail, path: string, ran: Ran, recursive: boolean): void => {
  if (ran.exitCode !== 0) throw failed(fail, path, ran, recursive);
};
