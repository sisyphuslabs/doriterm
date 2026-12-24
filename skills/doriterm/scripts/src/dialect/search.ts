// `files.glob` and `files.grep` of the unified dialect (#24, section 4), one implementation for
// every SDK here: a POSIX sh script each, run by the SDK's own machine call, read the same way.
import type { Fail } from "./kinds.ts";
import { checkOptions } from "./refusals.ts";
import { pathArg, quote } from "./shell-words.ts";

const MAGIC = /[*?[{]/;

/** The most matches one glob or grep returns, as bunshin's fs ops. */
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
  checkOptions(fail, "files.glob", options, ["limit"]);
  const limit = options.limit ?? SEARCH_LIMIT;
  const foldersOnly = namedIn(pattern) !== pattern;
  const base = searchBase(pattern);
  // Folders are listed with a trailing slash so a pattern can tell them from files.
  const found = await run(
    `find ${pathArg(base)} -mindepth 1 \\( -type d -exec printf '%s/\\n' {} + \\) -o -print 2>/dev/null`,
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

const grepFailure = (fail: Fail, path: string, ran: Searched): Error => {
  const said = ran.stderr.trim().split("\n").at(-1) || `grep exited ${ran.code ?? "by signal"}`;
  return /no such file/i.test(said)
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

export const grep = async (
  fail: Fail,
  run: RunScript,
  path: string,
  pattern: string,
  options: SearchOptions = {},
): Promise<Grepped> => {
  checkOptions(fail, "files.grep", options, ["limit"]);
  const limit = options.limit ?? SEARCH_LIMIT;
  // grep's own status is kept apart from the line cap: 0 found, 1 none, 2 a bad pattern or path.
  const ran = await run(
    [
      "exec 4>&1",
      `rc=$( { { grep -rIHb --null -E -e ${quote(pattern)} -- ${pathArg(path)}; echo $? >&3; } | sed -n '1,${limit + 1}p' >&4; } 3>&1 )`,
      `[ "$rc" -le 1 ] || exit ${GREP_FAILED}`,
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
  return { path, matches, truncated: lines.length > limit || ran.truncated };
};
