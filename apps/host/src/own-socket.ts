import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** Every folder above `path`, up to the root. */
function above(path: string): string[] {
  const parent = dirname(path);
  return parent === path ? [] : [parent, ...above(parent)];
}

const lines = (file: string): string[][] => {
  try {
    return readFileSync(file, "utf8")
      .split("\n")
      .map((line) => line.split(":"));
  } catch {
    return [];
  }
};

/**
 * Whether `gid` is this user's own group with nobody else in it, as Linux systems give each user, so what it may write only
 * this user may. A group these files do not name, or macOS' `staff` that all users share, is not.
 */
export function isOwnGroup(gid: number, user = process.getuid?.(), etc = "/etc"): boolean {
  if (process.platform !== "linux") return false;
  const users = lines(`${etc}/passwd`);
  const own = users.find((entry) => Number(entry[2]) === user)?.[0];
  const group = lines(`${etc}/group`).find((entry) => Number(entry[2]) === gid);
  if (own === undefined || group === undefined) return false;
  const members = [
    ...(group[3] ?? "").split(","),
    ...users.filter((entry) => Number(entry[3]) === gid).map(([name]) => name),
  ];
  return members.includes(own) && members.every((name) => name === "" || name === own);
}

/**
 * Refuses a state dir that is not this user's and closed to everyone else (#4079): a socket in a dir others can enter is one
 * they can reach. A link to it is followed, and what it leads to is judged, on the folder as opened. Nobody else may be able
 * to put another folder in its place, or in the link's: a folder above either that others may write to must be sticky, as
 * /tmp is. On Windows the dir's ACL is made private when it is created, and a link or junction is refused there.
 */
export function requirePrivateDir(
  stateDir: string,
  { follow = realpathSync, etc }: { readonly follow?: (path: string) => string; readonly etc?: string } = {},
): void {
  if (process.platform === "win32") return;
  const real = follow(stateDir);
  const own = process.getuid?.();
  const opened = openSync(real, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(opened);
    if (stat.uid !== own || (stat.mode & 0o077) !== 0) {
      throw new Error(
        `the state dir ${stateDir} must be a directory owned by this user (uid ${String(own)}) and closed to others (mode 0700); it is uid ${stat.uid}, mode ${(stat.mode & 0o777).toString(8)}`,
      );
    }
  } finally {
    closeSync(opened);
  }
  for (const folder of new Set([...above(real), ...above(resolve(stateDir))])) {
    const { mode, gid } = statSync(folder);
    if ((mode & 0o1000) !== 0) continue;
    const who =
      (mode & 0o002) !== 0 ? "everyone" : (mode & 0o020) !== 0 && !isOwnGroup(gid, own, etc) ? "its group" : undefined;
    if (who === undefined) continue;
    const close = who === "everyone" ? "o-w" : "g-w";
    throw new Error(
      `${who === "everyone" ? "anyone" : "others"} can replace the state dir, because ${who} may write to ${folder}: close it with chmod ${close}`,
    );
  }
}

/** host.sock must be this user's own socket, not a link to one. */
export function requireOwnSocket(unix: string): void {
  if (process.platform === "win32") return;
  const stat = lstatSync(unix);
  if (!stat.isSocket() || stat.uid !== process.getuid?.())
    throw new Error(
      "host.sock in the state dir is not this user's own socket: remove it, then start doriface-host again",
    );
}

/** Names the socket at `unix` now, so a caller can tell after it connected that this is still the one it judged. */
export function socketId(unix: string): string | undefined {
  const stat = lstatSync(unix, { bigint: true, throwIfNoEntry: false });
  return stat === undefined ? undefined : `${stat.dev}:${stat.ino}:${stat.ctimeNs}`;
}

/**
 * Whether a caller may ask at `unix` in `stateDir`: false when there is no socket, so nobody connects to one that turns up
 * later. The folder is judged before what is in it: only in one closed to others does a socket stay the one that was judged.
 */
export function hasOwnSocket(stateDir: string, unix: string): boolean {
  // Windows tells nothing about a socket's file, and keeps the folder private by its ACL.
  if (process.platform === "win32") return true;
  if (lstatSync(unix, { throwIfNoEntry: false }) === undefined) return false;
  requirePrivateDir(stateDir);
  requireOwnSocket(unix);
  return true;
}
