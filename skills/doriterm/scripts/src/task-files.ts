// One private folder with a JSON file per task: the asker's own records, and the tickets of a machine's workers. The
// folder is 0700 and a file 0600, both of this user; anything else found there is not read. A file counts for KEEP_MS
// from the `atMs` in it, whether or not it was swept.
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fail } from "./errors.ts";
import { count, isRaw, parseJson, type Raw } from "./json.ts";
import { badTask, isTaskId, stillKept } from "./task-seal.ts";

const MAX_BYTES = 16_384;
const NEW = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
// Without O_NONBLOCK a pipe that lies there would hold the read.
const OLD = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const FOLDER = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

export type TaskFile =
  | { readonly kind: "found"; readonly value: Raw }
  | { readonly kind: "none" | "expired" | "not_private" };

const hasErrno = (error: unknown, ...codes: readonly string[]): boolean =>
  error instanceof Error &&
  "code" in error &&
  typeof error.code === "string" &&
  codes.includes(error.code);

/** Windows has neither: there the user's profile folder is what keeps others out. */
const ownedHere = (stats: Stats): boolean =>
  process.getuid === undefined || stats.uid === process.getuid();
const closedToOthers = (stats: Stats): boolean =>
  process.getuid === undefined || (stats.mode & 0o077) === 0;

const orNone = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (error) {
    if (hasErrno(error, "ENOENT", "ENOTDIR")) return undefined;
    throw error;
  }
};

/** Runs a write; what the system refuses is told by its code. */
const written = async (folder: string, work: () => Promise<void>): Promise<void> => {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof Error && "code" in error && "errno" in error)) throw error;
    throw fail(
      "failed",
      "not_written",
      `nothing could be written in ${folder} (${String(error.code)})`,
      "make it a folder this user can write, with room on its disk, then call again",
    );
  }
};

type Folder = {
  readonly stat: () => Promise<Stats>;
  readonly chmod: (mode: number) => Promise<void>;
  readonly close: () => Promise<void>;
};

/** Windows opens no folder as a file, so there it is looked at by its name. */
const byName = (folder: string): Folder => ({
  stat: () => lstat(folder),
  chmod: async () => undefined,
  close: async () => undefined,
});

export const taskFiles = (folder: string, openFile: typeof open = open) => {
  const at = (id: string): string => {
    if (!isTaskId(id)) throw badTask();
    return join(folder, id);
  };

  const held = async (): Promise<Folder | "none" | "not_private"> => {
    if (process.getuid === undefined)
      return (await orNone(lstat(folder))) === undefined ? "none" : byName(folder);
    try {
      return await openFile(folder, FOLDER);
    } catch (error) {
      if (hasErrno(error, "ENOENT")) return "none";
      if (hasErrno(error, "ENOTDIR", "ELOOP", "EMLINK", "EACCES")) return "not_private";
      throw error;
    }
  };

  /**
   * Runs `work` while the folder is held open, and passes its result on only when that folder still has the name: what
   * was checked is what was used.
   */
  const inFolder = async <T>(
    others: "refuse" | "shut out",
    work: () => Promise<T>,
  ): Promise<T | "none" | "not_private"> => {
    const around = await held();
    if (typeof around === "string") return around;
    try {
      const stats = await around.stat();
      if (!stats.isDirectory() || !ownedHere(stats)) return "not_private";
      if (!closedToOthers(stats)) {
        if (others === "refuse") return "not_private";
        await around.chmod(0o700);
      }
      const done = await work();
      const named = await orNone(lstat(folder));
      return named?.ino === stats.ino && named.dev === stats.dev ? done : "not_private";
    } finally {
      await around.close();
    }
  };

  /** Has `work` write `path`, which goes again when the folder turns out to be another by then. */
  const keep = async (path: string, work: () => Promise<void>): Promise<void> => {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    let made = false;
    const kept = await inFolder("shut out", async () => {
      await work();
      made = true;
      return "kept" as const;
    });
    if (kept === "kept") return;
    if (made) await orNone(unlink(path));
    throw fail(
      "wrong_state",
      "not_private",
      `${folder} is not a folder of this user`,
      "move it away, so that a private one can be made, then call again",
    );
  };

  const create = async (path: string, value: Raw): Promise<void> => {
    const file = await openFile(path, NEW, 0o600);
    try {
      await file.writeFile(JSON.stringify(value));
    } finally {
      await file.close();
    }
  };

  const drop = async (id: string): Promise<void> => {
    const path = at(id);
    await inFolder("shut out", () => orNone(unlink(path)));
  };

  const contents = async (path: string): Promise<Raw | "none" | "not_private"> => {
    try {
      const file = await openFile(path, OLD);
      try {
        const stats = await file.stat();
        const safe = stats.isFile() && ownedHere(stats) && closedToOthers(stats);
        if (!safe || stats.size > MAX_BYTES) return "not_private";
        const value = parseJson(await file.readFile("utf8"));
        return isRaw(value) ? value : "not_private";
      } finally {
        await file.close();
      }
    } catch (error) {
      if (hasErrno(error, "ENOENT")) return "none";
      if (hasErrno(error, "ELOOP", "EMLINK", "EACCES", "ENXIO")) return "not_private";
      throw error;
    }
  };

  const read = async (id: string, nowMs: number): Promise<TaskFile> => {
    const path = at(id);
    const value = await inFolder("refuse", () => contents(path));
    if (value === "none" || value === "not_private") return { kind: value };
    if (stillKept(count(value, "atMs"), nowMs)) return { kind: "found", value };
    await drop(id);
    return { kind: "expired" };
  };

  const ids = async (): Promise<readonly string[]> =>
    ((await orNone(readdir(folder))) ?? []).filter(isTaskId);

  return {
    read,
    drop,
    ids,
    /** Writes a new file, never over one that is there. */
    add: async (id: string, value: Raw, nowMs: number): Promise<void> => {
      const path = at(id);
      await written(folder, () =>
        keep(path, async () => {
          // Reading drops the ones past their time, or those nobody asks for would stay.
          for (const each of await ids()) await read(each, nowMs);
          await create(path, value);
        }),
      );
    },
    /** Puts `value` in place of the file in one step, so a reader sees the old one or the new one. */
    replace: async (id: string, value: Raw): Promise<void> => {
      const path = at(id);
      const next = `${path}.${crypto.randomUUID()}`;
      await written(folder, () =>
        keep(path, async () => {
          await create(next, value);
          try {
            await rename(next, path);
          } catch (error) {
            await orNone(unlink(next));
            throw error;
          }
        }),
      );
    },
  };
};

export type TaskFiles = ReturnType<typeof taskFiles>;
