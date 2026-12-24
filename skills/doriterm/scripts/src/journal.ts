import { rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { DoritermError } from "./errors.ts";
import { count, isRaw, parseJson, rawOf, text, type Raw } from "./json.ts";
import {
  LockLost,
  SYSTEM_CLOCK,
  SYSTEM_PROCESSES,
  withLock,
  type Held,
  type JournalClock,
  type LockFiles,
  type LockProcesses,
} from "./journal-lock.ts";
import { parseOp, type Op } from "./ops.ts";

export type { JournalClock } from "./journal-lock.ts";

export type Entry = {
  readonly id: string;
  readonly at: string;
  readonly label: string;
  readonly ops: readonly Op[];
  /** The person's own words when the change moved their tabs on their word; undo may move them back. */
  readonly asked?: string;
  /** The document version the change made; entries of older SDKs have none. */
  readonly version?: number;
};

/** The write an entry stands for. */
export type Written = {
  readonly asked?: string | undefined;
  readonly version: number;
  /** When the write was sent, in ms since the epoch. */
  readonly sentAt: number;
};

export type Stacks = { readonly done: readonly Entry[]; readonly undone: readonly Entry[] };

export type Journal = {
  record(machine: string, label: string, ops: readonly Op[], written?: Written): Promise<Entry>;
  stacks(machine: string): Promise<Stacks>;
  markUndone(machine: string, id: string): Promise<void>;
  markRedone(machine: string, id: string): Promise<void>;
  /** Runs an undo or redo once the one before it is done, in this session or another. */
  inTurn<T>(step: () => Promise<T>): Promise<T>;
};

export const HISTORY_LIMIT = 50;

export type JournalOptions = {
  readonly processes?: LockProcesses;
  readonly files?: LockFiles;
  /** Fault injection: runs where a holder could stall, after it prepared its write. */
  readonly beforeCommit?: () => Promise<void>;
};

const COMMIT_ATTEMPTS = 4;

// What link() fails with on a filesystem that has no hard links.
const NO_LINKS = ["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS", "EXDEV"];

/** Which file was read: any write, by any SDK, replaces the file and changes it. */
type Identity = { readonly ino: number; readonly size: number; readonly mtimeMs: number } | "none";

type Loaded = { readonly identity: Identity; readonly stacks: ReadonlyMap<string, Stacks> };

const sameIdentity = (a: Identity, b: Identity): boolean =>
  a === "none" || b === "none"
    ? a === b
    : a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

const EMPTY: Stacks = { done: [], undone: [] };

/**
 * `done` with `entry` where its write belongs: below a change another session wrote later and
 * recorded first. Such a change was recorded after `sentAt`; a higher version recorded before
 * that is from a document that started over since.
 */
const inWriteOrder = (
  done: readonly Entry[],
  entry: Entry,
  written: Written | undefined,
): readonly Entry[] => {
  if (written === undefined) return [...done, entry];
  const isLater = (each: Entry): boolean =>
    each.version !== undefined &&
    each.version > written.version &&
    Date.parse(each.at) >= written.sentAt;
  const at = done.findLastIndex((each) => !isLater(each)) + 1;
  return [...done.slice(0, at), entry, ...done.slice(at)];
};

const parseEntry = (value: unknown): Entry | undefined => {
  const raw = rawOf(value);
  const [id, at, label] = [text(raw, "id"), text(raw, "at"), text(raw, "label")];
  const given = raw["ops"];
  if (id === undefined || at === undefined || label === undefined || !Array.isArray(given)) {
    return undefined;
  }
  const ops = given.map(parseOp).filter((op) => op !== undefined);
  if (ops.length !== given.length) return undefined;
  const [asked, version] = [text(raw, "asked"), count(raw, "version")];
  return {
    id,
    at,
    label,
    ops,
    ...(asked === undefined ? {} : { asked }),
    ...(version === undefined ? {} : { version }),
  };
};

export const fileJournal = (
  path: string,
  clock: JournalClock = SYSTEM_CLOCK,
  options: JournalOptions = {},
): Journal => {
  const processes = options.processes ?? SYSTEM_PROCESSES;
  const corrupt = (why: string): DoritermError =>
    new DoritermError(
      "journal",
      `${path} is not a journal this SDK can read (${why}); nothing was changed`,
      `move ${path} aside to start a new history`,
    );
  const stacksOf = (machine: string, value: unknown): Stacks => {
    if (value === undefined) return EMPTY;
    if (!isRaw(value)) throw corrupt(`the history of ${machine} is not an object`);
    const side = (key: keyof Stacks): readonly Entry[] => {
      const given = value[key] ?? [];
      if (!Array.isArray(given)) throw corrupt(`${machine}.${key} is not a list`);
      return given.map((entry: unknown, index) => {
        const parsed = parseEntry(entry);
        if (parsed === undefined)
          throw corrupt(`entry ${index} of ${machine}.${key} does not parse`);
        return parsed;
      });
    };
    return { done: side("done"), undone: side("undone") };
  };
  const identityNow = async (): Promise<Identity> =>
    stat(path).then(
      (info) => ({ ino: info.ino, size: info.size, mtimeMs: info.mtimeMs }),
      (error: unknown) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return "none";
        throw error;
      },
    );
  const load = async (): Promise<Loaded> => {
    // Taken before the read, so a write in between makes the fence refuse, never pass.
    const identity = await identityNow();
    const file = Bun.file(path);
    if (identity === "none" || !(await file.exists())) return { identity, stacks: new Map() };
    const value = parseJson(await file.text());
    if (!isRaw(value)) throw corrupt("it is not a JSON object");
    return {
      identity,
      stacks: new Map(
        Object.entries(value).map(([machine, raw]) => [machine, stacksOf(machine, raw)]),
      ),
    };
  };
  const save = async (held: Held, loaded: Loaded, machine: string, stacks: Stacks) => {
    const fresh = `${path}.${Bun.randomUUIDv7()}.new`;
    const next: Raw = Object.fromEntries([...loaded.stacks, [machine, stacks]]);
    try {
      await Bun.write(fresh, `${JSON.stringify(next, null, 1)}\n`);
      await options.beforeCommit?.();
      await held();
      // What remains: a holder that stalls between this check and the rename can still overwrite.
      if (!sameIdentity(await identityNow(), loaded.identity)) {
        throw new LockLost(`${path} was written by another session since this one read it`);
      }
      await rename(fresh, path);
    } catch (error) {
      // Best effort: the error to report is the first one.
      await rm(fresh, { force: true }).catch(() => undefined);
      throw error;
    }
  };
  const locked = async <T>(work: (held: Held) => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await withLock(path, clock, processes, work, options.files);
      } catch (error) {
        if (!(error instanceof LockLost) || attempt >= COMMIT_ATTEMPTS) throw error;
      }
    }
  };
  const move = (machine: string, id: string, from: keyof Stacks): Promise<void> =>
    locked(async (held) => {
      const all = await load();
      const stacks = all.stacks.get(machine) ?? EMPTY;
      const entry = stacks[from].find((candidate) => candidate.id === id);
      if (entry === undefined)
        throw new DoritermError(
          "journal",
          `no ${from} entry ${id}`,
          "dt.workspace.history() lists the entries there are",
        );
      const rest = stacks[from].filter((candidate) => candidate.id !== id);
      await save(
        held,
        all,
        machine,
        from === "done"
          ? { done: rest, undone: [...stacks.undone, entry] }
          : { done: [...stacks.done, entry], undone: rest },
      );
    });
  const dir = dirname(path);
  // The boundary where a filesystem error leaves the journal: typed, with what to do about it.
  const typed = <T>(work: () => Promise<T>): Promise<T> =>
    work().catch((error: unknown) => {
      if (error instanceof DoritermError || !(error instanceof Error) || !("code" in error)) {
        throw error;
      }
      const code = String(error.code);
      const call =
        "syscall" in error && typeof error.syscall === "string" ? error.syscall : "access";
      const noLinks = call === "link" && NO_LINKS.includes(code);
      throw new DoritermError(
        "journal",
        `${path}: ${code} ${call} failed (${error.message})`,
        noLinks
          ? `the journal needs a filesystem that supports hard links; keep ${dir} on one`
          : `check that ${dir} exists and this user can read and write it`,
      );
    });
  return {
    record: (machine, label, ops, written) =>
      typed(() =>
        locked(async (held) => {
          const all = await load();
          const entry: Entry = {
            id: Bun.randomUUIDv7(),
            at: clock.now().toISOString(),
            label,
            ops,
            ...(written === undefined ? {} : { version: written.version }),
            ...(written?.asked === undefined ? {} : { asked: written.asked }),
          };
          const before = (all.stacks.get(machine) ?? EMPTY).done;
          const done = inWriteOrder(before, entry, written).slice(-HISTORY_LIMIT);
          await save(held, all, machine, { done, undone: [] });
          return entry;
        }),
      ),
    stacks: (machine) => typed(async () => (await load()).stacks.get(machine) ?? EMPTY),
    markUndone: (machine, id) => typed(() => move(machine, id, "done")),
    markRedone: (machine, id) => typed(() => move(machine, id, "undone")),
    inTurn: (step) => typed(() => withLock(`${path}.step`, clock, processes, step, options.files)),
  };
};
