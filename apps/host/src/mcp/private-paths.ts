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

/** `name` without a stream name and the dots and spaces at its end; read once, however long it is. */
function withoutTail(name: string): string {
  const colon = name.indexOf(":");
  let end = colon === -1 ? name.length : colon;
  while (end > 0 && (name[end - 1] === "." || name[end - 1] === " ")) end -= 1;
  return name.slice(0, end);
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
    .map((name) => (/^(\.+|[a-z]:)$/.test(name) ? name : withoutTail(name)))
    .join("/");
};

/** `path` from the root, `~` as the home folder, its `..` where they stand. */
function rooted(path: string, { platform, home, cwd }: Place): string {
  const rules = rulesOf(platform);
  const atHome = path === "~" || path.startsWith("~/") || (platform === "win32" && path.startsWith("~\\"));
  const expanded = atHome ? `${home}${path.slice(1)}` : path;
  // Windows takes the .. out first, and a path there may leave out the drive or start from a drive's own folder.
  if (platform === "win32") return rules.resolve(cwd, expanded);
  return rules.isAbsolute(expanded) ? expanded : `${cwd}${rules.sep}${expanded}`;
}

/** `path` in full, `~` as the home folder. */
export const absolute = (path: string, place: Place): string => {
  const rules = rulesOf(place.platform);
  return rules.normalize(rooted(path, place));
};

/** As many links as a system follows before it gives up on a path. */
const MAX_LINKS = 40;
/** Why a look at a path finds nothing this user could open: none is there, or, but for Windows, a folder is shut. */
const NOT_THERE: ReadonlySet<unknown> = new Set([
  ...(process.platform === "win32" ? [] : ["EACCES"]),
  "ENOENT",
  "ENOTDIR",
  "EINVAL",
  "ERR_INVALID_ARG_VALUE",
]);

/** As long as a system lets one name be, in bytes. */
const MAX_NAME = 255;

/**
 * Whether a look that failed says that nothing is there under `name`. A path can be too long to name in full, and the
 * system still goes there by short links, so only a name that is too long by itself is no file's.
 */
const isNotThere = (error: unknown, name: string): boolean => {
  const code: unknown = Reflect.get(Object(error), "code");
  return NOT_THERE.has(code) || (code === "ENAMETOOLONG" && Buffer.byteLength(name) > MAX_NAME);
};

/**
 * Whether no system opens `path` for its length (bytes with the end mark, on Windows characters), its empty and `.` pieces
 * left out, which a program may drop before it opens the file. A longer word is no file's.
 * This holds as long as the file tools hand a path to the system as it is.
 */
function isTooLong(path: string, { platform }: Place): boolean {
  const pieces = path.split(rulesOf(platform).sep).filter((name) => name !== "" && name !== ".");
  const plain = pieces.join("/");
  return platform === "win32" ? plain.length >= 32_767 : Buffer.byteLength(plain) >= 4_096;
}

/** Names whose end depends on who opens them: what this process finds there says nothing about the one that will open it. */
const isOpenersOwn = (path: string, { platform }: Place): boolean =>
  platform === "darwin" && /^\/(dev\/fd|\.(vol|nofollow|resolve))(\/|$)/i.test(path);

interface Followed {
  readonly end: string;
  /** The last folder or file on the way that is there. */
  readonly there: string;
}

/**
 * Where `path` leads, followed as the system follows it: piece by piece, each link before the `..` after it, and a link
 * whose end is not there yet to that end. Windows takes the `..` out first. Nothing below a missing folder is looked at.
 * Undefined when the end cannot be told.
 */
function followed(path: string, place: Place): Followed | undefined {
  const rules = rulesOf(place.platform);
  const start = place.platform === "win32" ? absolute(path, place) : rooted(path, place);
  let { root: there } = rules.parse(start);
  /** The pieces that are not there, below `there`. */
  const missing: string[] = [];
  const open = start.slice(there.length).split(rules.sep).toReversed();
  for (let links = 0; open.length > 0;) {
    const name = open.pop();
    if (name === undefined || name === "" || name === ".") continue;
    if (name === "..") {
      if (missing.pop() === undefined) there = rules.dirname(there);
      continue;
    }
    if (missing.length > 0) {
      missing.push(name);
      continue;
    }
    const next = rules.join(there, name);
    if (isOpenersOwn(next, place)) return undefined;
    try {
      if (!lstatSync(next).isSymbolicLink()) {
        there = next;
        continue;
      }
      // Linux keeps such names there as links.
      if (place.platform === "linux" && next.startsWith("/proc/")) return undefined;
      const target = readlinkSync(next);
      if ((links += 1) > MAX_LINKS) return undefined;
      const { root } = rules.parse(target);
      // A target on Windows may leave out its drive: it is the drive the link is on.
      if (root !== "") there = root === rules.sep ? rules.parse(there).root : root;
      open.push(...target.slice(root.length).split(rules.sep).toReversed());
    } catch (error) {
      if (!isNotThere(error, name)) return undefined;
      missing.push(name);
    }
  }
  return { end: rules.join(there, ...missing), there };
}

/** Where `path` leads, or undefined when that cannot be told. */
export const leadsTo = (path: string, place: Place): string | undefined =>
  isTooLong(path, place) ? undefined : followed(path, place)?.end;

/** The last part of a plain path that is there, by the system's own word on each folder down to it. */
function standing(path: string, { platform }: Place): string {
  const rules = rulesOf(platform);
  let { root: at } = rules.parse(path);
  for (const name of path.slice(at.length).split(rules.sep)) {
    const next = rules.join(at, name);
    if (attempt(() => statSync(next)) === undefined) return at;
    at = next;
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
  if (within(full)) return true;
  if (isTooLong(path, place)) return false;
  const way = followed(path, place);
  if (way === undefined || within(way.end)) return true;
  const known = new Set(dirs.map(identity).filter((id) => id !== undefined));
  const isInside = (from: string): boolean => {
    const real = attempt(() => realpathSync.native(from));
    if (real === undefined) return false;
    if (within(real)) return true;
    for (let folder = real; ; folder = dirname(folder)) {
      const id = identity(folder);
      if (id !== undefined && known.has(id)) return true;
      if (dirname(folder) === folder) return false;
    }
  };
  // A file that is not there yet is judged by the nearest folder that is. Windows is asked for its own way there as well.
  return isInside(way.there) || (windows && isInside(standing(full, place)));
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
