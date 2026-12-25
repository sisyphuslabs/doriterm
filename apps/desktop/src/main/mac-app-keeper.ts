import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleValue, macBundles, partOf, previousOf, type BundleFiles } from "./mac-bundles.ts";
import { shipItState } from "./mac-installer-job.ts";
import type { Log } from "./window-state.ts";

const VERSION = "CFBundleShortVersionString";

/**
 * Whether Squirrel.Mac has an update of this app that it may still install. Its installer waits outside the app, for
 * days if need be, and starts once the app has ended for any reason; it deletes the unpacked update when it is done.
 */
export function updateWaits(caches: string, bundleId: string): boolean {
  let state: string;
  try {
    state = readFileSync(shipItState(caches, bundleId), "utf8");
  } catch {
    return false;
  }
  try {
    return macBundles.exists(fileURLToPath(String(Reflect.get(JSON.parse(state) as object, "updateBundleURL"))));
  } catch {
    // Not what we know: the kept version stays rather than go too early.
    return true;
  }
}

export interface MacKeeperOptions {
  /** The app that runs. */
  readonly app: string;
  readonly updateWaits: () => boolean;
  readonly log: Log;
  readonly files?: BundleFiles;
}

/**
 * Keeps the version that runs through its own update (#5076). Squirrel.Mac moves the installed app away and the new one
 * in once this app has ended, and an installer stopped between the two leaves nothing to start. So as the app ends for an
 * update, by Restart to update or by any orderly quit, it leaves a copy of itself beside it, which a person can find and
 * start (mac-previous-app.ts). The copy goes once a version has shown its page and no update waits. An app that crashes or
 * is forced to quit while an update waits leaves none, and the installer starts then too.
 */
export class MacAppKeeper {
  readonly #app: string;
  /** The version that runs, whatever lies in the app's place by now. */
  readonly #version: string | undefined;
  readonly #updateWaits: () => boolean;
  readonly #log: Log;
  readonly #files: BundleFiles;
  #shown = false;

  constructor({ app, updateWaits: waits, log, files = macBundles }: MacKeeperOptions) {
    this.#app = app;
    this.#version = bundleValue(app, VERSION);
    this.#updateWaits = waits;
    this.#log = log;
    this.#files = files;
  }

  /**
   * Before Squirrel gets an update: throws, with the reason, when there will be no room to keep this version. A clone
   * takes nearly none, but Squirrel unpacks a whole app of about this size at the same time.
   */
  fits(): void {
    if (!this.#mayWrite() || this.#isOurs(this.#copy)) return;
    const [folder, size] = [dirname(this.#app), this.#files.size(this.#app)];
    if (this.#files.free(folder) >= size) return;
    throw new Error(`The update needs ${Math.ceil(size / 1024 ** 2)} MB free in ${folder}`);
  }

  /** As the app ends for an update: throws, with the reason, when it cannot be kept. */
  keep(): void {
    const [files, copy] = [this.#files, this.#copy];
    if (!this.#mayWrite()) {
      // Squirrel then asks for an administrator's password; this app has no such right to put a copy there.
      this.#log(`update: ${dirname(copy)} cannot be written to, so the running version is not kept`);
      return;
    }
    // One of another version was kept by an update whose version, this one, has not shown its page.
    if (this.#isOurs(copy) || (files.exists(copy) && !this.#shown)) return;
    if (!this.#inPlace()) throw new Error(`${this.#app} is being replaced`);
    this.fits();
    const [part, start] = [partOf(this.#app), performance.now()];
    files.remove(part);
    try {
      files.copy(this.#app, part);
      files.remove(copy);
      files.rename(part, copy);
    } catch (error) {
      files.remove(part);
      throw error;
    }
    this.#log(`update: kept the running version in ${Math.round(performance.now() - start)} ms`);
  }

  /** The app is about to end by itself: with an update waiting, Squirrel's installer starts then. */
  leaving(): void {
    if (!this.#updateWaits()) return;
    try {
      this.keep();
    } catch (error) {
      // Nobody is left to ask, and the installer cannot be called back.
      this.#log(`update: the running version could not be kept: ${String(error)}`);
    }
  }

  /** The update was refused: nothing will move this app, unless an update before it still waits. */
  restore(): void {
    // One of another version is still needed until this one has shown its page.
    if (this.#shown || this.#isOurs(this.#copy)) this.#drop();
  }

  /** This version has shown its page, so the one before it is no longer needed. */
  started(): void {
    this.#shown = true;
    this.#drop();
  }

  get #copy(): string {
    return previousOf(this.#app);
  }

  #mayWrite(): boolean {
    return this.#files.writable(dirname(this.#app));
  }

  #inPlace(): boolean {
    return bundleValue(this.#app, VERSION) === this.#version;
  }

  #isOurs(copy: string): boolean {
    return this.#version !== undefined && bundleValue(copy, VERSION) === this.#version;
  }

  #drop(): void {
    // An installer that still waits may come back, and on another disk that first removes the app that is there. After that
    // another version can lie in this one's place, one that has never started.
    if (this.#updateWaits() || !this.#inPlace()) return;
    for (const path of [this.#copy, partOf(this.#app)]) {
      try {
        this.#files.remove(path);
      } catch (error) {
        this.#log(`update: ${path} could not be removed: ${String(error)}`);
      }
    }
  }
}
