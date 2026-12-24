import { link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { DoritermError } from "./errors.ts";
import { count, isRaw, parseJson, text } from "./json.ts";
import { lockWait } from "./journal-wait.ts";

export type JournalClock = {
  readonly now: () => Date;
  readonly sleep: (ms: number) => Promise<unknown>;
};

export type LockProcesses = {
  readonly pid: number;
  readonly host: string;
  readonly alive: (pid: number) => boolean;
};

/** The filesystem calls the lock makes that a filesystem may not support. */
export type LockFiles = { readonly link: (existing: string, created: string) => Promise<void> };

export const NODE_FILES: LockFiles = { link };

export const SYSTEM_CLOCK: JournalClock = { now: () => new Date(), sleep: Bun.sleep };

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs under another user.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

export const SYSTEM_PROCESSES: LockProcesses = {
  pid: process.pid,
  host: hostname(),
  alive: isRunning,
};

/** A lock whose holder still runs (or runs elsewhere) is broken only after this long. */
export const LOCK_BACKSTOP_MS = 60_000;
/** Longer than the backstop, so a waiter outlasts any lock a dead session left. */
export const LOCK_WAIT_MS = LOCK_BACKSTOP_MS + 15_000;

/** Proves the lock is still this session's; call it right before the write it guards. */
export type Held = () => Promise<void>;

/** This session's lock was broken while it held it; nothing it prepared was written. */
export class LockLost extends DoritermError {
  constructor(message: string) {
    super("journal", message, "read the window again and redo the change on top of it");
  }
}

type Owner = {
  readonly token: string | undefined;
  readonly at: number;
  readonly pid: number | undefined;
  readonly host: string | undefined;
};

const codeOf = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : undefined;

// Best effort: what is left behind is a stray file, never a held lock.
const discard = (path: string): Promise<void> =>
  rm(path, { recursive: true, force: true }).catch(() => undefined);

const ownerOf = async (lock: string): Promise<Owner | "gone"> => {
  try {
    const value = parseJson(await readFile(lock, "utf8"));
    const raw = isRaw(value) ? value : {};
    const at = count(raw, "at");
    if (at !== undefined) {
      return { token: text(raw, "token"), at, pid: count(raw, "pid"), host: text(raw, "host") };
    }
  } catch (error) {
    if (codeOf(error) === "ENOENT") return "gone";
    throw error;
  }
  return stat(lock).then(
    (info) => ({ token: undefined, at: info.mtimeMs, pid: undefined, host: undefined }),
    (error: unknown) => {
      if (codeOf(error) === "ENOENT") return "gone";
      throw error;
    },
  );
};

const isStale = (owner: Owner, clock: JournalClock, processes: LockProcesses): boolean => {
  const dead =
    owner.pid !== undefined && owner.host === processes.host && !processes.alive(owner.pid);
  const now = clock.now().getTime();
  // An `at` in the future (a clock that stepped back, or another host's) counts as now.
  return dead || now - Math.min(owner.at, now) > LOCK_BACKSTOP_MS;
};

/** The holder's own name for its lock file, there from before it takes the lock until it lets go. */
const claimOf = (lock: string, token: string): string => `${lock}.${token}.new`;

/** `link` fails when anything is already at `lock`. */
const tryTake = async (session: Session, lock: string): Promise<boolean> => {
  const claim = claimOf(lock, session.token);
  await writeFile(claim, JSON.stringify(ownerFor(session)));
  try {
    await session.files.link(claim, lock);
    return true;
  } catch (error) {
    await discard(claim);
    if (codeOf(error) === "EEXIST") return false;
    throw error;
  }
};

/**
 * Moves the lock aside if it is still the one owned by `token` (undefined: an owner-less lock).
 * The rename is atomic, so of several sessions only one moves a given lock; one that moved a
 * newer lock by mistake links it back from its owner's claim, which is gone once that owner let go.
 */
const removeIfOwned = async (
  lock: string,
  token: string | undefined,
  files: LockFiles,
): Promise<void> => {
  const aside = `${lock}.${Bun.randomUUIDv7()}.stale`;
  try {
    await rename(lock, aside);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return;
    throw error;
  }
  const moved = await ownerOf(aside);
  if (moved !== "gone" && moved.token !== undefined && moved.token !== token) {
    await files.link(claimOf(lock, moved.token), lock).catch((error: unknown) => {
      const code = codeOf(error);
      // ENOENT: its owner let go. EEXIST: a third session took the lock meanwhile; the one moved
      // aside learns it lost at Held.
      if (code !== "ENOENT" && code !== "EEXIST") throw error;
    });
  }
  await discard(aside);
};

/** The claim goes first: a lock put back after that finds none, one put back before it is removed. */
const letGo = async ({ token, files }: Session, lock: string): Promise<void> => {
  await discard(claimOf(lock, token));
  await removeIfOwned(lock, token, files);
};

type Session = {
  readonly lock: string;
  readonly token: string;
  readonly clock: JournalClock;
  readonly processes: LockProcesses;
  readonly files: LockFiles;
};

const ownerFor = ({ token, clock, processes }: Session): Owner => ({
  token,
  at: clock.now().getTime(),
  pid: processes.pid,
  host: processes.host,
});

/** Runs `work` while holding the guard that breakers and sweepers take turns through. */
const underGuard = async (session: Session, work: () => Promise<void>): Promise<void> => {
  const guard = `${session.lock}.break`;
  if (!(await tryTake(session, guard))) {
    const breaker = await ownerOf(guard);
    if (breaker !== "gone" && isStale(breaker, session.clock, session.processes)) {
      await removeIfOwned(guard, breaker.token, session.files);
    }
    return;
  }
  try {
    await work();
  } finally {
    await letGo(session, guard);
  }
};

/** Judged again inside the guard, so a lock another breaker already replaced is left alone. */
const breakStale = async (session: Session): Promise<boolean> => {
  let broke = false;
  await underGuard(session, async () => {
    const owner = await ownerOf(session.lock);
    if (owner === "gone" || !isStale(owner, session.clock, session.processes)) return;
    await removeIfOwned(session.lock, owner.token, session.files);
    broke = true;
  });
  return broke;
};

const sweepLeftovers = async (path: string, session: Session): Promise<void> => {
  const prefix = `${basename(path)}.`;
  const dir = dirname(path);
  const now = session.clock.now().getTime();
  const names = (await readdir(dir)).filter(
    (name) => name.startsWith(prefix) && (name.endsWith(".new") || name.endsWith(".stale")),
  );
  const old = (
    await Promise.all(
      names.map(async (name) => {
        const info = await stat(join(dir, name)).catch(() => undefined);
        return info !== undefined && now - info.mtimeMs > LOCK_BACKSTOP_MS ? [name] : [];
      }),
    )
  ).flat();
  if (old.length === 0) return;
  await underGuard(session, async () => {
    await Promise.all(old.map((name) => discard(join(dir, name))));
  });
};

export const withLock = async <T>(
  path: string,
  clock: JournalClock,
  processes: LockProcesses,
  work: (held: Held) => Promise<T>,
  files: LockFiles = NODE_FILES,
): Promise<T> => {
  const session: Session = {
    lock: `${path}.lock`,
    token: Bun.randomUUIDv7(),
    clock,
    processes,
    files,
  };
  const { lock, token } = session;
  await mkdir(dirname(path), { recursive: true });
  const wait = lockWait(LOCK_WAIT_MS);
  for (;;) {
    if (await tryTake(session, lock)) break;
    const owner = await ownerOf(lock);
    if (owner === "gone") continue;
    if (isStale(owner, clock, processes) && (await breakStale(session))) continue;
    if (wait.over()) {
      throw new DoritermError(
        "journal",
        `${lock} is held by another session; gave up after ${LOCK_WAIT_MS} ms`,
        "wait for the other session's change to finish, then retry",
      );
    }
    await clock.sleep(wait.pauseBehind(`${owner.token ?? ""}@${owner.at}`));
  }
  const held: Held = async () => {
    const owner = await ownerOf(lock);
    if (owner === "gone" || owner.token !== token) {
      throw new LockLost(`${lock} was broken as stale while this session held it`);
    }
  };
  try {
    await sweepLeftovers(path, session);
    return await work(held);
  } finally {
    // Best effort: the work's outcome stands, and a lock left behind is broken once stale.
    await letGo(session, lock).catch(() => undefined);
  }
};
