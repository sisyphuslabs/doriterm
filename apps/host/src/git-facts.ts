import type { HcConnection } from "@doriface/client";
import {
  GIT_FACTS_DOC,
  type GitFacts,
  type GitFactsDoc,
  type JsonValue,
  parseGitFacts,
  type Terminal,
  isConflict,
} from "@doriface/protocol";
import { GIT_TIMED_OUT, type RunGit, runGit } from "./git-run.ts";
import { GitWatches } from "./git-watch.ts";
import { type HcTarget, type KillableLink, openOnCore, spawnHcLink } from "./mesh/hc-machines.ts";
import { type GitPlaces, type GitTreeReads, readGitFacts } from "./git-read.ts";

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

// Key order is not content: parseGitFacts lists a directory's fields in its own order, collection in another.
const sortedKeys = (_key: string, value: unknown): unknown =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).toSorted(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
    : value;
const same = (a: GitFactsDoc | undefined, b: GitFactsDoc): boolean =>
  JSON.stringify(a, sortedKeys) === JSON.stringify(b, sortedKeys);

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
