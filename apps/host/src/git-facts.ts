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
import { type HcTarget, type KillableLink, openOnCore, spawnHcLink } from "./mesh/hc-machines.ts";

const TICK_MS = 5_000;
const GIT_TIMEOUT_MS = 5_000;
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

/** What `RunGit` returns for a `git` that was killed at the timeout, unlike one that exited non-zero. */
export const GIT_TIMED_OUT: unique symbol = Symbol("git timed out");

/**
 * Runs `git` in a directory and returns what it printed, `GIT_TIMED_OUT` when it was killed for being too slow, or
 * undefined when it exited non-zero (not a repository, the directory is gone).
 */
export type RunGit = (dir: string, args: readonly string[]) => Promise<string | undefined | typeof GIT_TIMED_OUT>;

/**
 * A `RunGit` that kills `git` after `timeoutMs`. Reads only: no optional locks (status would otherwise refresh the
 * index and take its lock under the user's feet), and no fsmonitor, which a repository's own config can point at a
 * program of its choosing.
 */
export const gitRunner =
  (timeoutMs: number = GIT_TIMEOUT_MS): RunGit =>
  async (dir, args) => {
    const child = Bun.spawn(["git", "-C", dir, "--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    try {
      const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      if (timedOut) return GIT_TIMED_OUT;
      return code === 0 ? out : undefined;
    } finally {
      clearTimeout(timer);
    }
  };

export const runGit: RunGit = gitRunner();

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
 * Each directory's repository's common git directory (`git rev-parse --git-common-dir`, where the refs its worktrees
 * share live), or null when git did not name one. Asked once per directory, so a tick reads origin's HEAD from its file
 * instead of starting a second `git` in every directory every tick (#3664).
 */
export type GitCommonDirs = Map<string, string | null>;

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

/** origin's HEAD as `git symbolic-ref --short` names it, from its file once `commonDirs` knows where that is. */
async function readOriginHead(
  dir: string,
  run: RunGit,
  commonDirs: GitCommonDirs,
): Promise<string | undefined | typeof GIT_TIMED_OUT> {
  if (!commonDirs.has(dir)) {
    const named = await run(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (named === GIT_TIMED_OUT) return named;
    const commonDir = named?.trim();
    commonDirs.set(dir, commonDir === undefined || commonDir === "" ? null : commonDir);
  }
  const commonDir = commonDirs.get(dir);
  const fromFile = commonDir === null || commonDir === undefined ? ASK_GIT : await originHeadFromFile(commonDir);
  if (fromFile !== ASK_GIT) return fromFile;
  return run(dir, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
}

/**
 * A directory's git facts, undefined when it is not in a repository, or `GIT_TIMED_OUT` when a read was too slow.
 * `commonDirs` carries where each directory's repository keeps its refs from one call to the next.
 */
export async function readGitFacts(
  dir: string,
  run: RunGit = runGit,
  commonDirs: GitCommonDirs = new Map(),
): Promise<GitFacts | undefined | typeof GIT_TIMED_OUT> {
  const status = await run(dir, ["status", "--porcelain=v2", "--branch", "--untracked-files=normal"]);
  if (status === undefined || status === GIT_TIMED_OUT) {
    // Not a repository (any more): one made there later is asked where its refs are afresh.
    if (status === undefined) commonDirs.delete(dir);
    return status;
  }
  const facts = parseStatus(status);
  const head = await readOriginHead(dir, run, commonDirs);
  // A slow origin read is not "no origin": guessing main/master could flip onDefault for a tick.
  if (head === GIT_TIMED_OUT) return GIT_TIMED_OUT;
  const origin = head?.trim();
  const defaultBranch = origin === undefined || origin === "" ? undefined : origin.replace(/^origin\//, "");
  const onDefault =
    facts.branch !== undefined &&
    (defaultBranch === undefined
      ? facts.branch === "main" || facts.branch === "master"
      : facts.branch === defaultBranch);
  return { ...facts, onDefault };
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
 * The facts of every directory that is in a repository. A directory whose read timed out keeps its facts from `memory`
 * for up to `KEEP_TIMED_OUT_TICKS` calls in a row; one that is not a repository (any more) drops at once.
 */
export async function collectGitFacts(
  dirs: readonly string[],
  run: RunGit = runGit,
  memory: GitFactsMemory = new Map(),
  commonDirs: GitCommonDirs = new Map(),
): Promise<GitFactsDoc> {
  const found: Record<string, GitFacts> = {};
  const queue = [...dirs];
  const worker = async (): Promise<void> => {
    for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
      // oxlint-disable-next-line no-await-in-loop -- each worker reads its directories one after another
      const facts = await readGitFacts(dir, run, commonDirs);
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
  for (const dir of commonDirs.keys()) if (!dirs.includes(dir)) commonDirs.delete(dir);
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
  /** Ends the ticks; settles once the current tick's `hc connect` child has exited. */
  stop(): Promise<void>;
  /** Kills the current tick's child if it has not exited, and returns the pids it killed. */
  kill(): readonly number[];
  /**
   * Settles once the tick in flight (if any) is over and its `hc connect` child has exited. The next tick waits on a
   * timer, so no child of the publisher's runs between this settling and the caller's next step.
   */
  settled(): Promise<void>;
}

/**
 * Keeps the git facts of this host's terminals on its own core, every few seconds over a `hc connect` child of each
 * tick's own. A client reads them for this machine, or `on` a machine whose own host writes them there.
 */
export function publishGitFacts(
  core: HcTarget,
  log: (line: string) => void,
  link: (core: HcTarget) => KillableLink = spawnHcLink,
  run: RunGit = runGit,
): GitFactsPublisher {
  let stopped = false;
  let child: KillableLink | undefined;
  let childOpen = false;
  let exited: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastError: string | undefined;
  const memory: GitFactsMemory = new Map();
  const commonDirs: GitCommonDirs = new Map();
  const tick = async (): Promise<void> => {
    if (stopped) return;
    try {
      // Inside the try: a spawn that fails (hc gone, its directory removed) is logged like any other failed tick.
      const current = link(core);
      child = current;
      childOpen = true;
      exited = new Promise<void>((resolve) =>
        current.onClose(() => {
          childOpen = false;
          resolve();
        }),
      );
      try {
        const connection = await openOnCore(current, core);
        try {
          const listed = await connection.call("terminal.list", {});
          await writeGitFacts(connection, await collectGitFacts(dirsOf(listed.terminals), run, memory, commonDirs));
          lastError = undefined;
        } finally {
          connection.close();
        }
      } finally {
        current.close();
        await exited;
      }
    } catch (error) {
      const line = `host: cannot write the git facts on its core: ${String(error)}`;
      if (!stopped && line !== lastError) log(line);
      lastError = line;
    }
    if (!stopped) timer = setTimeout(start, TICK_MS);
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
