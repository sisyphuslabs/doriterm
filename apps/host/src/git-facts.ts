import type { HcConnection } from "@doriface/client";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  GIT_FACTS_DOC,
  type GitFacts,
  type GitFactsDoc,
  HcRpcError,
  type JsonValue,
  parseGitFacts,
  type Terminal,
} from "@doriface/protocol";
import { guardFor, workTreeOf } from "./git-guard.ts";
import { GIT_TIMED_OUT, GIT_TIMEOUT_MS, type GitEnv, gitReader, type RunGit, runGit } from "./git-run.ts";
import { type GitPlace, GitWatches } from "./git-watch.ts";
import { type HcTarget, type KillableLink, openOnCore, spawnHcLink } from "./mesh/hc-machines.ts";

export { GIT_TIMED_OUT, gitRunner, type RunGit, runGit } from "./git-run.ts";

const TICK_MS = 5_000;
/** At most this many directories are read per tick, and this many at once. */
const MAX_DIRS = 64;
const PARALLEL = 4;

/**
 * A directory whose read timed out keeps its last facts for this many ticks in a row (about 3 x (5 s timeout + 5 s
 * tick) = 30 s), then drops them. One slow `git status` (a cold cache, a busy disk, a large checkout) usually answers on
 * the next tick, so the row should not blink; a read that keeps timing out means git is stuck there (a hung mount, a
 * huge tree), and facts that old should not keep showing as current.
 */
export const KEEP_TIMED_OUT_TICKS = 3;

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

const missing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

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
    if (!missing(error)) return ASK_GIT;
    // No loose ref: no origin HEAD, unless the refs live in a reftable (or that cannot be told).
    const reftable = await lstat(join(commonDir, "reftable")).then(
      () => true,
      (failure: unknown) => !missing(failure),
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

/** The directories this core's own live terminals sit in: each one's foreground cwd, else its cwd. */
export function dirsOf(terminals: readonly Terminal[]): string[] {
  const dirs = new Set<string>();
  for (const terminal of terminals) {
    if (terminal.state !== "live" || terminal.address.includes("/")) continue;
    dirs.add(terminal.foreground?.cwd ?? terminal.cwd);
  }
  return [...dirs].slice(0, MAX_DIRS);
}

/** Each directory's last published facts, and how many reads in a row have timed out since. */
export type GitFactsMemory = Map<string, { readonly facts: GitFacts; readonly timeouts: number }>;

/**
 * The facts of every directory that is in a repository, each work tree read once however many of them it holds. A directory whose read timed out keeps its facts from `memory`
 * for up to `KEEP_TIMED_OUT_TICKS` calls in a row; one that is not a repository (any more) drops at once. With
 * `watches`, a directory nothing changed in since its last read keeps its facts from `memory` without starting git.
 */
export async function collectGitFacts(
  dirs: readonly string[],
  run: RunGit = runGit,
  memory: GitFactsMemory = new Map(),
  places: GitPlaces = new Map(),
  watches?: GitWatches,
  now: () => number = Date.now,
): Promise<GitFactsDoc> {
  const found: Record<string, GitFacts> = {};
  // Every directory is taken before the first read begins: one taken while a read of its tree was under way would lose a
  // change that read came too early for.
  const queue = dirs.filter((dir) => watches === undefined || watches.take(dir, now()));
  for (const dir of dirs) {
    const unchanged = queue.includes(dir) ? undefined : memory.get(dir);
    if (unchanged !== undefined) found[dir] = unchanged.facts;
  }
  const trees: GitTreeReads = new Map();
  const worker = async (): Promise<void> => {
    for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
      // oxlint-disable-next-line no-await-in-loop -- each worker reads its directories one after another
      const facts = await readGitFacts(dir, run, places, process.env, trees);
      watches?.read(
        dir,
        facts === GIT_TIMED_OUT ? undefined : facts === undefined ? "no repository" : places.get(dir),
        now(),
      );
      const kept = memory.get(dir);
      if (facts === GIT_TIMED_OUT && kept !== undefined && kept.timeouts < KEEP_TIMED_OUT_TICKS) {
        found[dir] = kept.facts;
        memory.set(dir, { facts: kept.facts, timeouts: kept.timeouts + 1 });
      } else if (facts !== undefined && facts !== GIT_TIMED_OUT) {
        found[dir] = facts;
        memory.set(dir, { facts, timeouts: 0 });
      } else memory.delete(dir);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  for (const dir of memory.keys()) if (!dirs.includes(dir)) memory.delete(dir);
  for (const dir of places.keys()) if (!dirs.includes(dir)) places.delete(dir);
  watches?.keep(dirs);
  const dirsInOrder = Object.fromEntries(dirs.filter((dir) => dir in found).map((dir) => [dir, found[dir]]));
  return { v: 1, dirs: dirsInOrder as Record<string, GitFacts> };
}

const isConflict = (error: unknown): boolean => error instanceof HcRpcError && error.kind === "conflict";

const same = (a: GitFactsDoc | undefined, b: GitFactsDoc): boolean => JSON.stringify(a) === JSON.stringify(b);

const toJson = (doc: GitFactsDoc): JsonValue => ({
  v: 1,
  dirs: Object.fromEntries(Object.entries(doc.dirs).map(([dir, facts]) => [dir, { ...facts }])),
});

async function writeOnce(connection: Pick<HcConnection, "call">, doc: GitFactsDoc): Promise<"written" | "unchanged"> {
  const current = await connection.call("doc.get", { name: GIT_FACTS_DOC });
  if (same(parseGitFacts(current.value), doc)) return "unchanged";
  await connection.call("doc.set", { name: GIT_FACTS_DOC, value: toJson(doc), version: current.version });
  return "written";
}

/** Writes `doc` unless the core holds it already; a `conflict` (another writer moved the document) is read and written once more. */
export function writeGitFacts(
  connection: Pick<HcConnection, "call">,
  doc: GitFactsDoc,
): Promise<"written" | "unchanged"> {
  return writeOnce(connection, doc).catch((error: unknown) =>
    isConflict(error) ? writeOnce(connection, doc) : Promise.reject(error),
  );
}

export interface GitFactsPublisher {
  /** Ends the ticks and closes the persistent `hc connect` child; settles once that child has exited. */
  stop(): Promise<void>;
  /** Kills the `hc connect` child if it has not exited, and returns the pids it killed. */
  kill(): readonly number[];
  /**
   * Settles once the tick in flight (if any) is over. The next tick waits on a timer.
   */
  settled(): Promise<void>;
}

/**
 * Keeps the git facts of this host's terminals on its own core, reusing one persistent `hc connect` child across
 * ticks and reopening it if the core restarts or a call fails (#3664). A client reads them for this machine, or `on` a
 * machine whose own host writes them there.
 */
export function publishGitFacts(
  core: HcTarget,
  log: (line: string) => void,
  link: (core: HcTarget) => KillableLink = spawnHcLink,
  run: RunGit = runGit,
  tickMs: number = TICK_MS,
): GitFactsPublisher {
  let stopped = false;
  let open: HcConnection | undefined;
  let child: KillableLink | undefined;
  let childOpen = false;
  let exited: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastError: string | undefined;
  const stopping = new AbortController();
  const memory: GitFactsMemory = new Map();
  const places: GitPlaces = new Map();
  const watches = new GitWatches();

  const dropConnection = async (): Promise<void> => {
    const currentOpen = open;
    const currentChild = child;
    const currentExited = exited;
    open = undefined;
    currentOpen?.close();
    currentChild?.close();
    await currentExited;
  };

  const tick = async (): Promise<void> => {
    if (stopped) return;
    try {
      let connection = open;
      if (connection === undefined || connection.closed) {
        if (connection !== undefined || childOpen) await dropConnection();
        if (stopped) return;
        // Inside the try: a spawn that fails (hc gone, its directory removed) is logged like any other failed tick.
        const next = link(core);
        const closed = Promise.withResolvers<void>();
        next.onClose(() => {
          if (child === next) childOpen = false;
          closed.resolve();
        });
        child = next;
        childOpen = true;
        exited = closed.promise;
        connection = await openOnCore(next, core, { signal: stopping.signal });
        if (stopped) {
          connection.close();
          next.close();
          await closed.promise;
          return;
        }
        open = connection;
      }
      const listed = await connection.call("terminal.list", {});
      if (stopped) return;
      const doc = await collectGitFacts(dirsOf(listed.terminals), run, memory, places, watches);
      if (stopped) return;
      await writeGitFacts(connection, doc);
      lastError = undefined;
    } catch (error) {
      const line = `host: cannot write the git facts on its core: ${String(error)}`;
      if (!stopped && line !== lastError) log(line);
      lastError = line;
      await dropConnection();
    }
    if (!stopped) timer = setTimeout(start, tickMs);
  };
  let running: Promise<void> = Promise.resolve();
  function start(): void {
    running = tick();
  }
  start();
  return {
    settled: () => running,
    stop() {
      stopped = true;
      clearTimeout(timer);
      stopping.abort(new Error("the host is stopping"));
      watches.close();
      open?.close();
      open = undefined;
      child?.close();
      return exited;
    },
    kill() {
      if (child?.kill === undefined || child.pid === undefined || !childOpen) return [];
      child.kill("SIGKILL");
      return [child.pid];
    },
  };
}
