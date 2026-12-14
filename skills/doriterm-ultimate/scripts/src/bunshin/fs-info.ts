import { join } from "node:path";
import { LIST_LIMIT } from "./fs-args.ts";
import { must, pathArg, quote, type Remote } from "./remote.ts";

export type PathKind = "file" | "directory" | "symlink" | "other";

/** bunshin's fs.stat result, plus the mode bits and modification time hc can also give. */
export type Stat = {
  readonly path: string;
  readonly kind: PathKind;
  readonly sizeBytes: number;
  readonly readonly: boolean;
  readonly mode: number;
  readonly mtimeMs: number;
};

export type ListEntry = {
  readonly name: string;
  readonly path: string;
  readonly kind: PathKind;
  readonly sizeBytes: number;
  readonly readonly: boolean;
};

const TYPE_BITS = { file: 0o100000, directory: 0o040000, symlink: 0o120000, other: 0 } as const;

const kindOf = (word: string): PathKind =>
  word === "file" || word === "directory" || word === "symlink" ? word : "other";

const KIND_TEST = (link: string): string =>
  `if ${link}; then t=symlink; elif [ -d "$p" ]; then t=directory; elif [ -f "$p" ]; then t=file; else t=other; fi`;

// bunshin calls a path readonly when its mode has no write bit at all (handlers-fs-runtime.ts).
const readonlyMode = (perms: number): boolean => (perms & 0o222) === 0;

const permsOf = (word: string | undefined): number =>
  Number.parseInt(String(numberOf(word, "mode")), 8);

const numberOf = (word: string | undefined, what: string): number => {
  const value = Number(word);
  if (word === undefined || word === "" || !Number.isFinite(value)) {
    throw new Error(`unreadable ${what} from the machine: '${word ?? ""}'`);
  }
  return value;
};

/**
 * Stat a path. With `follow`, a symlink answers for the file it points at, as a read needs; a
 * broken link is then missing.
 */
export const stat = async (
  remote: Remote,
  path: string,
  options: { readonly follow?: boolean } = {},
): Promise<Stat> => {
  const follow = options.follow === true;
  const L = follow ? "-L " : "";
  const exists = follow ? `[ -e "$p" ]` : `{ [ -e "$p" ] || [ -L "$p" ]; }`;
  const script = [
    `p=${pathArg(path)}`,
    `${exists} || { printf '%s\\n' ${quote(`ENOENT: no such file or directory, stat '${path}'`)} >&2; exit 44; }`,
    KIND_TEST(follow ? "false" : `[ -L "$p" ]`),
    `s=$(stat ${L}-c '%a %s %Y' "$p" 2>/dev/null || stat ${L}-f '%Lp %z %m' "$p") || exit 1`,
    `echo "$t $s"`,
  ].join("\n");
  const [kind = "", perms, size, mtime] = (await must(remote, script)).stdout.trim().split(" ");
  const type = kindOf(kind);
  return {
    path,
    kind: type,
    sizeBytes: numberOf(size, "size"),
    readonly: readonlyMode(permsOf(perms)),
    mode: TYPE_BITS[type] + permsOf(perms),
    mtimeMs: numberOf(mtime, "modification time") * 1000,
  };
};

export const listDir = async (
  remote: Remote,
  path: string,
  options: { readonly limit?: number } = {},
): Promise<{
  readonly path: string;
  readonly entries: readonly ListEntry[];
  readonly truncated: boolean;
}> => {
  // GNU stat takes -c, BSD stat -f: asked once, not by a failing call per entry (on macOS that
  // doubled the processes, and a folder of 1001 entries took seconds).
  const script = [
    `cd ${pathArg(path)} || exit 1`,
    "if stat -c %a . >/dev/null 2>&1; then F=-c; S='%a %s'; else F=-f; S='%Lp %z'; fi",
    "for f in .* *; do",
    '  case $f in .|..) continue;; esac; p="./$f"',
    '  [ -e "$p" ] || [ -L "$p" ] || continue',
    `  ${KIND_TEST(`[ -L "$p" ]`)}`,
    '  s=$(stat "$F" "$S" "$p") || exit 1',
    '  printf \'%s %s %s\\0\' "$t" "$s" "$f"',
    "done",
  ].join("\n");
  const all = (await must(remote, script)).stdout
    .split("\0")
    .filter((record) => record !== "")
    .map((record): ListEntry => {
      const [kind = "", perms, size, ...name] = record.split(" ");
      const joined = name.join(" ");
      return {
        name: joined,
        path: join(path, joined),
        kind: kindOf(kind),
        sizeBytes: numberOf(size, "size"),
        readonly: readonlyMode(permsOf(perms)),
      };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const limit = options.limit ?? LIST_LIMIT.fallback;
  return { path, entries: all.slice(0, limit), truncated: all.length > limit };
};
