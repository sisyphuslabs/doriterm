import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, renameSync, rmSync, statfsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const PREVIOUS = " (previous).app";

/** The app this program lies in: `<app>/Contents/MacOS/<program>`. */
export const bundleOf = (program: string): string => dirname(dirname(dirname(program)));
/** Where the version that runs is kept through an update, beside it, under a name a person can find. */
export const previousOf = (app: string): string => join(dirname(app), `${basename(app, ".app")}${PREVIOUS}`);
/** The app a kept version belongs to, or undefined for an app that is none. */
export const originalOf = (app: string): string | undefined =>
  app.endsWith(PREVIOUS) ? `${app.slice(0, -PREVIOUS.length)}.app` : undefined;
/** A copy that is not finished; a dot keeps it out of sight, and it is only ever renamed into place whole. */
export const partOf = (app: string): string => join(dirname(app), `.${basename(app, ".app")}.part`);

/** What an app's Info.plist says; electron-builder writes it as XML. Undefined when it is not there. */
export function bundleValue(app: string, key: string): string | undefined {
  try {
    const plist = readFileSync(join(app, "Contents", "Info.plist"), "utf8");
    return new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(plist)?.[1];
  } catch {
    return undefined;
  }
}

/** What `codesign --verify --verbose=2` answered: it names the files on stdout and complains on stderr. */
export interface SealCheck {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}
/**
 * Whether an app is whole. One that a person has only added files to is; a file that codesign calls modified may be one
 * that Squirrel's installer was stopped at while it copied.
 */
export function isWhole({ status, stdout, stderr }: SealCheck): boolean {
  const said = `${stdout}\n${stderr}`;
  return status === 0 || (/^file added: /m.test(said) && !/^file (?:modified|missing): /m.test(said));
}

/** The steps on app bundles that need macOS, so the rest is tested on any system. */
export interface BundleFiles {
  /** Copies a whole app; on APFS the copy shares its space with the original. */
  readonly copy: (from: string, to: string) => void;
  /** Never replaces an app: renaming a folder over one that has content fails. */
  readonly rename: (from: string, to: string) => void;
  readonly remove: (path: string) => void;
  readonly exists: (path: string) => boolean;
  /** Whether every file the app was signed with is there, unchanged. */
  readonly whole: (app: string) => boolean;
  readonly writable: (folder: string) => boolean;
  readonly size: (app: string) => number;
  readonly free: (folder: string) => number;
}

export const macBundles: BundleFiles = {
  copy: (from, to) => {
    const { status, stderr } = spawnSync("/bin/cp", ["-cRp", from, to], { encoding: "utf8" });
    if (status !== 0) throw new Error(`${from} could not be copied: ${stderr.split("\n")[0] ?? ""}`);
    // The app that runs has been let in already; with the mark macOS would run the copy from another, hidden place.
    spawnSync("/usr/bin/xattr", ["-dr", "com.apple.quarantine", to], { stdio: "ignore" });
  },
  rename: renameSync,
  remove: (path) => rmSync(path, { recursive: true, force: true }),
  exists: existsSync,
  whole: (app) => isWhole(spawnSync("/usr/bin/codesign", ["--verify", "--verbose=2", app], { encoding: "utf8" })),
  writable: (folder) => {
    try {
      accessSync(folder, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
  size: (app) => Number(execFileSync("/usr/bin/du", ["-sk", app], { encoding: "utf8" }).split(/\s/)[0]) * 1024,
  free: (folder) => {
    const { bavail, bsize } = statfsSync(folder);
    return bavail * bsize;
  },
};
