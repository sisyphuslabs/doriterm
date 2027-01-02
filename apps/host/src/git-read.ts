import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { GitFacts } from "@doriface/protocol";
import { guardFor, workTreeOf } from "./git-guard.ts";
import { GIT_TIMED_OUT, GIT_TIMEOUT_MS, type GitEnv, gitReader, type RunGit, runGit } from "./git-run.ts";
import type { GitPlace } from "./git-watch.ts";
import { isMissing } from "./state/files.ts";

/** What `git status --porcelain=v2 --branch` says about the branch and the work tree. */
export function parseStatus(text: string): Omit<GitFacts, "onDefault"> {
  let head: string | undefined;
  let ahead = 0;
  let behind = 0;
  let dirty = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("# branch.head ")) head = line.slice("# branch.head ".length);
    else if (line.startsWith("# branch.ab ")) {
      const counts = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
      if (counts !== null) {
        ahead = Number(counts[1]);
        behind = Number(counts[2]);
      }
    } else if (line !== "" && !line.startsWith("#")) dirty = true;
  }
  const detached = head === "(detached)";
  const facts = { detached, ahead, behind, dirty };
  return detached || head === undefined ? facts : { branch: head, ...facts };
}

/**
 * Each directory's repository: its work tree, and its common git directory (`git rev-parse --git-common-dir`, where the
 * refs its worktrees share live) or null when git did not name one. The common directory is asked once per work tree,
 * so a tick reads origin's HEAD from its file instead of starting a second `git` in every directory every tick (#3664),
 * and the two are what a tick watches to tell whether the directory needs reading again.
 */
export type GitPlaces = Map<string, Exclude<GitPlace, "no repository">>;

/** Read from the file, the answer is git's to give: the ref is not a plain symbolic ref to an origin branch. */
const ASK_GIT: unique symbol = Symbol("ask git");

const ORIGIN_HEAD_REF = /^ref: refs\/remotes\/(origin\/\S+)\s*$/;

/**
 * What `git symbolic-ref --short refs/remotes/origin/HEAD` prints, from the loose ref file a files-backend repository
 * keeps it in (git never packs a symbolic ref): `origin/<branch>`, or undefined when there is no such ref. A reftable
 * repository, something other than a regular file (a FIFO would never end a read), or a ref that is not a plain symbolic
 * ref to an origin branch is left to git.
 */
async function originHeadFromFile(commonDir: string): Promise<string | undefined | typeof ASK_GIT> {
  const file = join(commonDir, "refs", "remotes", "origin", "HEAD");
  try {
    const stats = await lstat(file);
    if (!stats.isFile()) return ASK_GIT;
    return ORIGIN_HEAD_REF.exec(await readFile(file, "utf8"))?.[1] ?? ASK_GIT;
  } catch (error) {
    if (!isMissing(error)) return ASK_GIT;
    // No loose ref: no origin HEAD, unless the refs live in a reftable (or that cannot be told).
    const reftable = await lstat(join(commonDir, "reftable")).then(
      () => true,
      (failure: unknown) => !isMissing(failure),
    );
    return reftable ? ASK_GIT : undefined;
  }
}

type KnownPlace = Exclude<GitPlace, "no repository">;

/**
 * origin's HEAD as `git symbolic-ref --short` names it, from its file once `known` says where that is, and the place it
 * was read at.
 */
async function readOriginHead(
  tree: string,
  top: string,
  run: RunGit,
  known: KnownPlace | undefined,
): Promise<{ readonly head: string | undefined | typeof GIT_TIMED_OUT; readonly place: KnownPlace | undefined }> {
  let place = known;
  if (place === undefined) {
    const named = await run(tree, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (named === GIT_TIMED_OUT) return { head: named, place };
    const common = named?.trim();
    place = { top, common: common === undefined || common === "" ? null : common };
  }
  const fromFile = place.common === null ? ASK_GIT : await originHeadFromFile(place.common);
  if (fromFile !== ASK_GIT) return { head: fromFile, place };
  return { head: await run(tree, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]), place };
}

interface TreeRead {
  readonly facts: GitFacts | undefined | typeof GIT_TIMED_OUT;
  /** Where the repository is, undefined when there is none or it is not known yet. */
  readonly place: KnownPlace | undefined;
}

/** The reads of one round by work tree: every folder of a tree has its facts, so they share one read (#5005). */
export type GitTreeReads = Map<string, Promise<TreeRead>>;

/** Reads the facts of the work tree `top` with git run in `tree`, which is `top` unless git could name none. */
async function readTree(
  tree: string,
  top: string,
  known: KnownPlace | undefined,
  run: RunGit,
  env: GitEnv,
): Promise<TreeRead> {
  const guard = await guardFor(tree, gitReader(GIT_TIMEOUT_MS, env), env, top);
  if (guard === GIT_TIMED_OUT) return { facts: guard, place: known };
  if (guard === undefined) return { facts: undefined, place: undefined };
  const flags = [
    ...(guard.noRenames ? ["--no-renames"] : []),
    ...(guard.ignoreSubmodulesDirty ? ["--ignore-submodules=dirty"] : []),
  ];
  const status = await run(
    tree,
    ["status", "--porcelain=v2", "--branch", "--untracked-files=normal", ...flags],
    guard.overrides,
  );
  // Not a repository (any more): one made there later is asked where its refs are afresh.
  if (status === undefined) return { facts: undefined, place: undefined };
  if (status === GIT_TIMED_OUT) return { facts: status, place: known };
  const facts = parseStatus(status);
  const { head, place } = await readOriginHead(tree, top, run, known);
  // A slow origin read is not "no origin": guessing main/master could flip onDefault for a tick.
  if (head === GIT_TIMED_OUT) return { facts: head, place };
  const origin = head?.trim();
  const defaultBranch = origin === undefined || origin === "" ? undefined : origin.replace(/^origin\//, "");
  const onDefault =
    facts.branch !== undefined &&
    (defaultBranch === undefined
      ? facts.branch === "main" || facts.branch === "master"
      : facts.branch === defaultBranch);
  return { facts: { ...facts, onDefault }, place };
}

/**
 * A directory's git facts, undefined when it is not in a repository, or `GIT_TIMED_OUT` when a read was too slow.
 * `places` carries where each directory's repository is from one call to the next. `env` is the
 * environment `run` starts git with: the guard reads the repositories' filter config, and finds git-crypt, through it.
 * `status` runs with the guard's overrides, so no program a repository's own config names starts. `trees` holds the reads
 * already begun this round: a directory whose work tree is among them takes that read's answer.
 */
export async function readGitFacts(
  dir: string,
  run: RunGit = runGit,
  places: GitPlaces = new Map(),
  env: GitEnv = process.env,
  trees: GitTreeReads = new Map(),
): Promise<GitFacts | undefined | typeof GIT_TIMED_OUT> {
  const top = await workTreeOf(dir, gitReader(GIT_TIMEOUT_MS, env));
  if (top === GIT_TIMED_OUT) return top;
  if (top === undefined) {
    places.delete(dir);
    return undefined;
  }
  const tree = top === "" ? dir : top;
  const before = places.get(dir);
  let read = trees.get(tree);
  if (read === undefined) {
    read = readTree(tree, top, before?.top === top ? before : undefined, run, env);
    trees.set(tree, read);
  }
  const { facts, place } = await read;
  if (place === undefined) places.delete(dir);
  else places.set(dir, place);
  return facts;
}
