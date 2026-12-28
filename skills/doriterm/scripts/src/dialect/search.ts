// `files.glob` and `files.grep` of the unified dialect (#24, section 4), one implementation for
// every SDK here: a POSIX sh script each, run by the SDK's own machine call, read the same way.
import type { Fail } from "./kinds.ts";
import { checkOptions } from "./refusals.ts";
import { pathArg, quote } from "./shell-words.ts";

const MAGIC = /[*?[{]/;

/** How many matches one glob or grep returns unless told otherwise, and the most of bunshin's fs ops. */
export const SEARCH_LIMIT = 10_000;

export type SearchOptions = { readonly limit?: number };

/** What one run of a search script gave back. */
export type Searched = {
  readonly code: number | undefined;
  readonly bytes: Uint8Array;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly truncated: boolean;
  readonly ms: number;
};

/** Runs a POSIX sh script on the machine with the longest limit its core allows. */
export type RunScript = (script: string) => Promise<Searched>;

export type GrepMatch = {
  readonly path: string;
  readonly byteOffset: number;
  readonly snippet: string;
  readonly utf8Lossy: boolean;
};

export type Globbed = {
  readonly pattern: string;
  readonly matches: readonly string[];
  readonly truncated: boolean;
};

export type Grepped = {
  readonly path: string;
  readonly matches: readonly GrepMatch[];
  readonly truncated: boolean;
  /** What grep said of each file or folder it could not read; absent when it read them all. */
  readonly skipped?: readonly string[];
};

/** A trailing slash asks for folders, as in a shell; the folder part is what names the base. */
const namedIn = (pattern: string): string =>
  pattern.length > 1 && pattern.endsWith("/") ? pattern.replace(/\/+$/, "") : pattern;

/** The folder a glob starts in: what it lists lies below it. */
export const searchBase = (pattern: string): string => literalBase(namedIn(pattern));

const literalBase = (pattern: string): string => {
  const parts = pattern.split("/");
  const first = parts.findIndex((part) => MAGIC.test(part));
  const base = (first < 0 ? parts.slice(0, -1) : parts.slice(0, first)).join("/");
  return base === "" ? (pattern.startsWith("/") ? "/" : ".") : base;
};

/**
 * How many folders below its base a pattern can match in, as find's option; none for `**`. No
 * reading of its braces has more slashes than the pattern.
 */
const depthOf = (pattern: string, base: string): string => {
  if (pattern.includes("**")) return "";
  const parts = (path: string) => path.split("/").filter((part) => part !== "").length;
  // The base is spelled out in the pattern, but for the working folder's ".".
  const spelled = base !== "." || pattern.startsWith("./");
  return ` -maxdepth ${parts(pattern) - (spelled ? parts(base) : 0)}`;
};

const limitOf = (fail: Fail, call: string, options: SearchOptions): number => {
  checkOptions(fail, call, options, ["limit"]);
  const limit = options.limit ?? SEARCH_LIMIT;
  if (Number.isSafeInteger(limit) && limit >= 1) return limit;
  throw fail(
    "usage",
    "bad_options",
    `${call}: limit ${String(limit)} is no count`,
    `pass a whole number from 1, or leave it out for ${SEARCH_LIMIT}`,
  );
};

/** The complete lines of a reply hc may have cut: a cut leaves its last line partial. */
const wholeLines = (output: string, cut: boolean, separator: string): readonly string[] => {
  const lines = output.split(separator);
  const complete = cut ? lines.slice(0, -1) : lines;
  return complete.filter((line) => line !== "");
};

export const glob = async (
  fail: Fail,
  run: RunScript,
  pattern: string,
  options: SearchOptions = {},
): Promise<Globbed> => {
  const limit = limitOf(fail, "files.glob", options);
  const named = namedIn(pattern);
  const foldersOnly = named !== pattern;
  const base = literalBase(named);
  // Folders are listed with a trailing slash so a pattern can tell them from files; -H enters a base
  // that is a link.
  const found = await run(
    `find -H ${pathArg(base)} -mindepth 1${depthOf(named, base)} \\( -type d -exec printf '%s/\\n' {} + \\) -o -print 2>/dev/null`,
  );
  if (found.timedOut) {
    throw fail(
      "timeout",
      "timed_out",
      `glob ${pattern} timed out after ${found.ms} ms before the listing finished`,
      "start the pattern from a narrower folder than the one it searched",
    );
  }
  // find names entries under "." as "./name"; a pattern without a folder part has no "./".
  const unprefixed = base === "." && !pattern.startsWith("./");
  const matcher = new Bun.Glob(pattern);
  const all = wholeLines(found.stdout, found.truncated, "\n")
    .map((path) => (unprefixed && path.startsWith("./") ? path.slice(2) : path))
    .filter((path) => !foldersOnly || path.endsWith("/"))
    .map((path) => (foldersOnly ? path : path.replace(/\/$/, "")))
    .filter((path) => matcher.match(path))
    .toSorted();
  return {
    pattern,
    matches: all.slice(0, limit),
    truncated: all.length > limit || found.truncated,
  };
};

const GREP_FAILED = 2;
const MISSING = 3;

const grepFailure = (fail: Fail, path: string, ran: Searched): Error => {
  const said = ran.stderr.trim().split("\n").at(-1) || `grep exited ${ran.code ?? "by signal"}`;
  return ran.code === MISSING
    ? fail(
        "not_found",
        "not_found",
        `no such path: ${path}`,
        "files.list(folder) shows what is in its folder",
      )
    : fail(
        "failed",
        "grep_failed",
        said,
        "the message is what grep said; check the pattern is an extended regex",
      );
};

/** Files that went while grep ran are no news, nor is a remark about the pattern. */
const skippedIn = (stderr: string): readonly string[] =>
  stderr
    .split("\n")
    .filter((line) => line.startsWith("grep: ") && !/^grep: warning: |No such file/.test(line))
    .map((line) => line.slice("grep: ".length));

export const grep = async (
  fail: Fail,
  run: RunScript,
  path: string,
  pattern: string,
  options: SearchOptions = {},
): Promise<Grepped> => {
  const limit = limitOf(fail, "files.grep", options);
  const [regex, target] = [quote(pattern), pathArg(path)];
  // The pattern and the path are judged first: after that a status of 2 is a file grep could not
  // read, whose message is in stderr. grep takes no more matches of one file than are asked for, and
  // head ends it once it has enough (141 or 2).
  const ran = await run(
    [
      "export LC_MESSAGES=C; exec 4>&1",
      `grep -E -e ${regex} </dev/null >/dev/null; [ $? -le 1 ] || exit ${GREP_FAILED}`,
      `[ -e ${target} ] || exit ${MISSING}`,
      `[ -r ${target} ] || { echo "it cannot be read: permission denied" >&2; exit ${GREP_FAILED}; }`,
      `rc=$( { { grep -rIHb --null -m ${limit + 1} -E -e ${regex} -- ${target}; echo $? >&3; } | head -n ${limit + 1} >&4; } 3>&1 )`,
      `case $rc in 0 | 1 | 2 | 141) ;; *) exit ${GREP_FAILED} ;; esac`,
    ].join("\n"),
  );
  if (ran.timedOut)
    throw fail(
      "timeout",
      "timed_out",
      `grep timed out after ${ran.ms} ms`,
      "grep a narrower folder, or glob for the files first",
    );
  if (ran.code !== 0) throw grepFailure(fail, path, ran);
  const strict = new TextDecoder("utf-8", { fatal: true });
  const lines = wholeLines(ran.stdout, ran.truncated, "\n");
  const raw = Buffer.from(ran.bytes).toString("latin1").split("\n");
  const matches = lines.slice(0, limit).flatMap((line, index): GrepMatch[] => {
    const hit = /^([^\0]*)\0(\d+):(.*)$/s.exec(line);
    if (hit === null) return [];
    const original = Buffer.from(raw[index] ?? "", "latin1");
    let utf8Lossy = false;
    try {
      strict.decode(original);
    } catch {
      utf8Lossy = true;
    }
    return [{ path: hit[1] ?? "", byteOffset: Number(hit[2]), snippet: hit[3] ?? "", utf8Lossy }];
  });
  const truncated = lines.length > limit || ran.truncated;
  const skipped = truncated ? [] : skippedIn(ran.stderr);
  return { path, matches, truncated, ...(skipped.length === 0 ? {} : { skipped }) };
};
