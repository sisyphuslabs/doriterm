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

// One record per entry: kind letter, size, name, each ended by a NUL, so any name survives.
export const LIST_SCRIPT = [
  `[ -e "$1" ] || [ -L "$1" ] || exit ${MISSING}`,
  `[ -d "$1" ] || exit ${NOT_DIR}`,
  'cd -- "$1" || exit 1',
  "for f in * .[!.]* ..?*; do",
  '  [ -e "$f" ] || [ -L "$f" ] || continue',
  '  if [ -L "$f" ]; then k=l; s=0; elif [ -d "$f" ]; then k=d; s=0;',
  '  elif [ -f "$f" ]; then k=f; s=$(wc -c < "$f" | tr -d " "); else k=o; s=0; fi',
  '  printf \'%s\\0%s\\0%s\\0\' "$k" "$s" "$f"',
  "done",
].join("\n");

export const DELETE_SCRIPT = [
  `[ -e "$1" ] || [ -L "$1" ] || exit ${MISSING}`,
  `if [ -d "$1" ] && [ ! -L "$1" ]; then [ "$2" = r ] || exit ${IS_DIR}; rm -rf -- "$1"; else rm -f -- "$1"; fi`,
].join("\n");

// `files.readBytes`: the size first, then the bytes from `$2` (1-based) on, at most `$3` of them,
// so each range fits one exec reply.
export const SIZE_SCRIPT = [`[ -e "$1" ] || exit ${MISSING}`, 'wc -c < "$1"'].join("\n");
export const RANGE_SCRIPT = 'tail -c +"$2" -- "$1" | head -c "$3"';

const KIND = { f: "file", d: "dir", l: "link", o: "other" } as const;

const isLetter = (value: string): value is keyof typeof KIND => Object.hasOwn(KIND, value);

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

export const entriesOf = (fail: Fail, path: string, ran: Ran): readonly FileEntry[] => {
  if (ran.exitCode !== 0) throw failed(fail, path, ran, false);
  const fields = ran.stdout.split("\u0000");
  const entries: FileEntry[] = [];
  for (let at = 0; at + 2 < fields.length; at += 3) {
    const [letter = "o", size = "0", name = ""] = fields.slice(at, at + 3);
    entries.push({ name, kind: isLetter(letter) ? KIND[letter] : "other", bytes: Number(size) });
  }
  return entries.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
};

export const sizeOf = (fail: Fail, path: string, ran: Ran): number => {
  if (ran.exitCode !== 0) throw failed(fail, path, ran, false);
  return Number(ran.stdout.trim());
};

export const deleted = (fail: Fail, path: string, ran: Ran, recursive: boolean): void => {
  if (ran.exitCode !== 0) throw failed(fail, path, ran, recursive);
};
