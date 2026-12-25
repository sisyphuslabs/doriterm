import { lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";

export interface Place {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  /** Where a relative path starts. */
  readonly cwd: string;
}

const rulesOf = (platform: NodeJS.Platform): typeof posix => (platform === "win32" ? win32 : posix);
const set = (value: string | undefined): string | undefined => (value === "" ? undefined : value);

/** Where herdr-core keeps its state on this machine: every document it saves, the owner's included. */
export function coreStateDirOf(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
) {
  const { join } = rulesOf(platform);
  const local =
    platform === "win32"
      ? (set(env["LOCALAPPDATA"]) ?? join(set(env["USERPROFILE"]) ?? home, "AppData", "Local"))
      : join(home, ".local", "state");
  return join(set(env["XDG_STATE_HOME"]) ?? local, "herdr-core");
}

/**
 * One spelling for all that name the same path: compatibility-folded lower case, as macOS and Windows ignore case and a
 * look-alike letter may stand for a plain one, `/` for both separators, and on Windows no stream name (`file::$DATA`)
 * and no dots or spaces at the end of a name, which it drops.
 */
const spelling = (path: string, windows: boolean): string => {
  const folded = path.normalize("NFKC").toLowerCase();
  if (!windows) return folded;
  return folded
    .replaceAll("\\", "/")
    .replace(/^\/\/[?.]\//, "")
    .split("/")
    .map((name) =>
      /^\.+$/.test(name) ? name : /^[a-z]:$/.test(name) ? name : name.replace(/:.*$/, "").replace(/[. ]+$/, ""),
    )
    .join("/");
};

/** `path` from the root, `~` as the home folder, its `..` where they stand. */
function rooted(path: string, { platform, home, cwd }: Place): string {
  const rules = rulesOf(platform);
  const atHome = path === "~" || path.startsWith("~/") || (platform === "win32" && path.startsWith("~\\"));
  const expanded = atHome ? `${home}${path.slice(1)}` : path;
  return rules.isAbsolute(expanded) ? expanded : `${cwd}${rules.sep}${expanded}`;
}

/** `path` in full, `~` as the home folder. */
export const absolute = (path: string, place: Place): string => {
  const rules = rulesOf(place.platform);
  return rules.normalize(rules.isAbsolute(path) ? path : rules.resolve(place.cwd, rooted(path, place)));
};

/** As many links as a system follows before it gives up on a path. */
const MAX_LINKS = 40;
/** Why a look at a path finds nothing this user could open: none is there, or, but for Windows, a folder is shut. */
const NOT_THERE: ReadonlySet<unknown> = new Set([
  ...(process.platform === "win32" ? [] : ["EACCES"]),
  "ENOENT",
  "ENOTDIR",
  "ENAMETOOLONG",
  "EINVAL",
  "ERR_INVALID_ARG_VALUE",
]);

/**
 * Where `path` leads, followed as the system follows it: piece by piece, each link before the `..` after it, and a link
 * whose end is not there yet to that end. Windows takes the `..` out first. Undefined when that cannot be told.
 */
function followed(path: string, place: Place): string | undefined {
  const rules = rulesOf(place.platform);
  const start = place.platform === "win32" ? absolute(path, place) : rooted(path, place);
  let { root: at } = rules.parse(start);
  const open = start.slice(at.length).split(rules.sep).toReversed();
  for (let links = 0; open.length > 0;) {
    const name = open.pop();
    if (name === undefined || name === "" || name === ".") continue;
    if (name === "..") {
      at = rules.dirname(at);
      continue;
    }
    const next = rules.join(at, name);
    try {
      if (!lstatSync(next).isSymbolicLink()) {
        at = next;
        continue;
      }
      const target = readlinkSync(next);
      if ((links += 1) > MAX_LINKS) return undefined;
      const { root } = rules.parse(target);
      if (root !== "") at = root;
      open.push(...target.slice(root.length).split(rules.sep).toReversed());
    } catch (error) {
      if (!NOT_THERE.has(Reflect.get(Object(error), "code"))) return undefined;
      at = next;
    }
  }
  return at;
}

const attempt = <T>(ask: () => T): T | undefined => {
  try {
    return ask();
  } catch {
    // Nothing is there, or this user may not look: there is nothing of it to compare either.
    return undefined;
  }
};

/** The folder as the file system knows it, whatever it is called on the way: a link, a short name or a share of it. */
const identity = (path: string): string | undefined =>
  attempt(() => {
    const { dev, ino } = statSync(path, { bigint: true });
    return ino === 0n ? undefined : `${dev}:${ino}`;
  });

/**
 * Whether `path` is one of `dirs` or in one of them, by its spelling, by where its links lead, or by the folder itself. A
 * path whose end cannot be told counts as one.
 */
export function isWithin(path: string, dirs: readonly string[], place: Place): boolean {
  const windows = place.platform === "win32";
  const { dirname } = rulesOf(place.platform);
  const full = absolute(path, place);
  const bases = dirs.flatMap((dir) => [dir, attempt(() => realpathSync.native(dir)) ?? dir]);
  const names = bases.map((dir) => spelling(rulesOf(place.platform).normalize(dir), windows).replace(/\/+$/, ""));
  const within = (candidate: string): boolean => {
    const spelled = spelling(candidate, windows);
    return names.some((name) => spelled === name || spelled.startsWith(`${name}/`));
  };
  const end = followed(path, place);
  if (end === undefined || within(full) || within(end)) return true;
  const known = new Set(dirs.map(identity).filter((id) => id !== undefined));
  // A file that is not there yet is judged by the nearest folder that is.
  for (let at = end; ; at = dirname(at)) {
    const real = attempt(() => realpathSync.native(at));
    if (real !== undefined) {
      if (within(real)) return true;
      for (let folder = real; ; folder = dirname(folder)) {
        const id = identity(folder);
        if (id !== undefined && known.has(id)) return true;
        if (dirname(folder) === folder) return false;
      }
    }
    if (dirname(at) === at) return false;
  }
}

const REMOTE = [
  /(^|\/)\.local\/state\/(doriface-host(-[^/]*)?|herdr-core)(\/|$)/,
  /(^|\/)appdata\/local\/herdr-core(\/|$)/,
  // The short names Windows gives these folders.
  /(^|\/)(dorifa|herdr-)~\d+(\/|$)/,
];

/**
 * Whether a path on another machine names a state folder of its host or its core. This host cannot resolve `~`, a link or
 * a relative path there, nor tell its system, so the usual places of all systems count.
 */
export const namesRemoteState = (path: string): boolean => {
  const spelled = posix.normalize(spelling(path, true));
  return REMOTE.some((place) => place.test(spelled));
};
