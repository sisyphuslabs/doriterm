import { execFile } from "node:child_process";
import { bundleValue, macBundles, partOf, type BundleFiles } from "./mac-bundles.ts";
import type { StartedVersions } from "./mac-started-versions.ts";
import type { Log } from "./window-state.ts";

const LOOK_MS = 500;
const GIVE_UP_MS = 60_000;
const VERSION = "CFBundleShortVersionString";

export interface PreviousAppOptions {
  /** This copy, and the app it was made from. */
  readonly copy: string;
  readonly original: string;
  readonly log: Log;
  readonly versions: Pick<StartedVersions, "opened" | "doesNotStart">;
  /** Opens the app; whether macOS took it. */
  readonly open: (app: string) => Promise<boolean>;
  /** Whether Squirrel's installer runs: what it has moved half may still become whole. */
  readonly installing: () => Promise<boolean>;
  /** Takes Squirrel's installer off launchd's list, which would start it again under the app put back. */
  readonly dismissInstaller: () => Promise<void>;
  /** Whether the app runs. */
  readonly running: () => Promise<boolean>;
  /** Asks the person whether to go back to this version from `version`, which did not start. */
  readonly goBack: (version: string) => Promise<boolean>;
  /** Tells the person that the app could not be taken away for that, and that this version stays open instead. */
  readonly stays: (why: string) => Promise<void>;
  /** Takes an app away so that the person can still get it back. */
  readonly trash: (app: string) => Promise<void>;
  readonly files?: BundleFiles;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/**
 * A kept version (mac-app-keeper.ts) that was started, by a person or by a link macOS gave it. It never runs beside the
 * app it was made from: it opens that one, and puts it back first when an update that stopped half way took it. The copy
 * itself stays until the app has shown its page. So a person who starts it again, after it has opened an app that has never
 * shown one and does not run now, has a new version that does not start: they are asked whether to go back to this one
 * (#5125). Resolves to false when there is still no app to open: then the person is better off with this one.
 */
export async function openOriginal({
  copy,
  original,
  log,
  versions,
  open,
  installing,
  dismissInstaller,
  running,
  goBack,
  stays,
  trash,
  files = macBundles,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}: PreviousAppOptions): Promise<boolean> {
  let deadline = now() + GIVE_UP_MS;
  let broken = false;
  let dismissed = false;
  const openIt = (): Promise<boolean> => {
    versions.opened(bundleValue(original, VERSION) ?? "");
    return open(original);
  };
  const doesNotStart = async (version: string): Promise<boolean> =>
    version !== bundleValue(copy, VERSION) &&
    versions.doesNotStart(version) &&
    !(await running()) &&
    !(await installing()) &&
    goBack(version);
  // Each look does one step, on what is there now, and none while Squirrel's installer works: on another disk that would
  // copy over an app we had put back and started.
  const look = async (): Promise<boolean> => {
    if (files.whole(original)) {
      const version = bundleValue(original, VERSION);
      if (version !== undefined && (await doesNotStart(version))) {
        log(`previous version: goes back from ${version}`);
        try {
          await trash(original);
        } catch (error) {
          // An app an administrator put there, say. Looking on would only ask the same again.
          deadline = 0;
          await stays(error instanceof Error ? error.message : String(error));
          throw error;
        }
        // The person took their time to answer.
        deadline = now() + GIVE_UP_MS;
        return false;
      }
      return openIt();
    }
    if (await installing()) broken = false;
    else if (!dismissed) {
      dismissed = true;
      await dismissInstaller();
      // It may have come back meanwhile, and have done something.
      return look();
    } else if (!files.exists(original)) {
      const start = now();
      putBack(copy, original, files);
      log(`previous version: put ${original} back in ${now() - start} ms`);
      return openIt();
    } else if (broken) await trash(original);
    else broken = true;
    return false;
  };
  log(`previous version: opens ${original}`);
  while (now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- one look after the other, each on what the last one left
    const opened = await look().catch((error: unknown) => {
      log(`previous version: ${String(error)}`);
      return false;
    });
    if (opened) return true;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await sleep(LOOK_MS);
  }
  return false;
}

/** Whoever puts an app there first wins: the rename fails when there is one, and the next look finds it. */
function putBack(copy: string, original: string, files: BundleFiles): void {
  const part = partOf(original);
  files.remove(part);
  try {
    files.copy(copy, part);
    files.rename(part, original);
  } finally {
    files.remove(part);
  }
}

export interface ShownOptions {
  /** The app forgets that it was opened once it has shown its page. */
  readonly versions: Pick<StartedVersions, "pending">;
  /** Whether the app runs. */
  readonly running: () => Promise<boolean>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/**
 * Waits for the page of the app that was opened: macOS looks through an app it has not seen before, which took up to half a
 * minute on another disk, and meanwhile a person sees only the sign of this version. `ended`: the app ran and is gone.
 */
export async function untilShown({
  versions,
  running,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}: ShownOptions): Promise<"shown" | "ended" | "slow"> {
  const deadline = now() + GIVE_UP_MS;
  let ran = false;
  while (now() < deadline) {
    if (!versions.pending) return "shown";
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    const runs = await running();
    // Looked at again: it may have shown its page and been quit since.
    if (ran && !runs) return versions.pending ? "ended" : "shown";
    ran = runs;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await sleep(LOOK_MS);
  }
  return "slow";
}

const succeeds = (program: string, args: readonly string[]): Promise<boolean> =>
  new Promise((resolve) => execFile(program, args, (error) => resolve(error === null)));

export const openWithMacOS = (app: string): Promise<boolean> => succeeds("/usr/bin/open", [app]);
/** Whether the program of `app` runs; a copy beside it, under another name, does not count. */
export const appRuns = (app: string): Promise<boolean> =>
  succeeds("/usr/bin/pgrep", ["-f", `^${app.replaceAll(/[.()[\]{}*+?^$|\\]/g, "\\$&")}/Contents/MacOS/`]);
export const installerRuns = (bundleId: string): Promise<boolean> =>
  succeeds("/usr/bin/pgrep", ["-f", `${bundleId}.ShipIt`]);
