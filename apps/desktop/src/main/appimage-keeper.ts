import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { readSaved, writeSaved, type Log } from "./window-state.ts";

/** The file steps, so a test can stop between any two of them and stand in for a file system without hard links. */
export interface KeeperFiles {
  readonly link: (from: string, to: string) => void;
  readonly copy: (from: string, to: string) => void;
  readonly rename: (from: string, to: string) => void;
  readonly remove: (path: string) => void;
  /** Bytes this user may still write in the folder. */
  readonly free: (folder: string) => number;
  readonly sameDisk: (a: string, b: string) => boolean;
}

const realFiles: KeeperFiles = {
  link: linkSync,
  copy: (from, to) => {
    copyFileSync(from, to, constants.COPYFILE_FICLONE);
    chmodSync(to, statSync(from).mode);
  },
  rename: renameSync,
  remove: (path) => rmSync(path, { force: true }),
  free: (folder) => {
    const { bavail, bsize } = statfsSync(folder);
    return bavail * bsize;
  },
  sameDisk: (a, b) => statSync(a).dev === statSync(b).dev,
};

/** An install that began: the app's own file, its second name, and the file the new version lands in, at its full size. */
interface Kept {
  readonly original: string;
  readonly second: string;
  readonly installed: string;
  readonly size: number;
}

const readKept = (file: string, log?: Log): Kept | undefined => {
  const saved = readSaved(file, log);
  if (typeof saved !== "object" || saved === null) return undefined;
  const [original, second, installed, size] = ["original", "second", "installed", "size"].map((name) =>
    Reflect.get(saved, name),
  );
  return typeof original === "string" &&
    typeof second === "string" &&
    typeof installed === "string" &&
    typeof size === "number"
    ? { original, second, installed, size }
    : undefined;
};

const sizeOf = (path: string): number | undefined => statSync(path, { throwIfNoEntry: false })?.size;

export interface KeeperOptions {
  /** The AppImage this app runs from (its runtime's APPIMAGE). */
  readonly appImage: string;
  /** Where an install that began is recorded across its restart. */
  readonly record: string;
  readonly log: Log;
  readonly files?: KeeperFiles;
}

/**
 * Keeps an AppImage startable through its own update (#5055). electron-updater deletes the installed file first and moves
 * the new one in afterwards, so a move that fails, or an app stopped between the two, would leave nothing to start.
 * Before that the running version gets a second name beside the first, which can be started like any AppImage; it goes
 * only once a version has started from another file.
 */
export class AppImageKeeper {
  #appImage: string;
  readonly #record: string;
  readonly #log: Log;
  readonly #files: KeeperFiles;

  constructor({ appImage, record, log, files = realFiles }: KeeperOptions) {
    this.#appImage = appImage;
    this.#record = record;
    this.#log = log;
    this.#files = files;
  }

  /** The file this app runs from, by its present name. */
  get appImage(): string {
    return this.#appImage;
  }

  /** Before anything is deleted: refuses, with the reason, an install that could not finish, and keeps the running version. */
  keep(update: string): void {
    const original = this.#appImage;
    const own = sizeOf(original);
    if (own === undefined)
      throw new Error(
        `${original} is not there any more. Another copy of Doriterm may have updated it; start that one.`,
      );
    const size = sizeOf(update);
    if (size === undefined || size === 0)
      throw new Error("The downloaded update is not there any more. Restart Doriterm to download it again.");
    accessSync(update, constants.R_OK);
    const folder = dirname(original);
    const moved = this.#files.sameDisk(update, folder) ? 0 : size;
    this.#needs(folder, moved);
    const second = join(folder, `${basename(original).replace(/\.AppImage$/i, "")}.previous.AppImage`);
    const part = `${second}.part`;
    this.#files.remove(part);
    try {
      this.#files.link(original, part);
    } catch {
      // No hard links here (exFAT, some network folders): a copy, if there is room for it beside the new version.
      this.#needs(folder, moved + own);
      try {
        this.#files.copy(original, part);
      } catch (error) {
        this.#files.remove(part);
        throw error;
      }
    }
    this.#files.rename(part, second);
    // Renaming one hard link of a file over another does nothing, and leaves both.
    this.#files.remove(part);
    // electron-updater keeps a file name without a version, and otherwise takes the new version's.
    const installed = /\d+\.\d+\.\d+/.test(basename(original)) ? join(folder, basename(update)) : original;
    if (!writeSaved(this.#record, { original, second, installed, size } satisfies Kept, this.#log)) {
      this.#files.remove(second);
      throw new Error("Doriterm could not record the update, so it was not started.");
    }
  }

  #needs(folder: string, bytes: number): void {
    if (bytes === 0 || this.#files.free(folder) >= bytes) return;
    throw new Error(`The update needs ${Math.ceil(bytes / 1024 ** 2)} MB free in ${folder}.`);
  }

  /** After a refused install: the version that runs has its own name again. */
  restore(): void {
    const kept = readKept(this.#record, this.#log);
    if (kept !== undefined) this.#putBack(kept);
  }

  /**
   * At launch: started by its second name with no new version in place, the last install stopped half way, and this
   * version takes its own name back.
   */
  launched(): void {
    const kept = readKept(this.#record, this.#log);
    if (kept === undefined || this.#appImage !== kept.second || sizeOf(kept.installed) === kept.size) return;
    this.#putBack(kept);
    if (existsSync(kept.original)) this.#appImage = kept.original;
  }

  /** Once this version has shown its page: started from any other file, it no longer needs the one kept. */
  started(): void {
    const kept = readKept(this.#record, this.#log);
    if (kept === undefined || this.#appImage === kept.second || !existsSync(this.#appImage)) return;
    this.#files.remove(kept.second);
    this.#files.remove(this.#record);
  }

  #putBack({ original, second, installed, size }: Kept): void {
    if (!existsSync(second)) return;
    try {
      this.#files.rename(second, original);
      this.#files.remove(second);
      this.#files.remove(this.#record);
    } catch (error) {
      this.#log(`update: ${second} could not be put back: ${String(error)}`);
      return;
    }
    // What a broken move left; a whole file there is another copy's finished update.
    if (installed === original || sizeOf(installed) === size) return;
    try {
      this.#files.remove(installed);
    } catch (error) {
      this.#log(`update: ${installed} could not be removed: ${String(error)}`);
    }
  }
}
