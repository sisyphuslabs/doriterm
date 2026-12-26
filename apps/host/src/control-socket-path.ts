import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, rmdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const CONTROL_SOCKET_NAME = "host.sock";

/** The longest Unix socket path a system accepts, in bytes; Windows uses a named pipe. */
const LIMITS: Readonly<Record<string, number>> = { darwin: 104, linux: 107 };

/** The longest control socket path on `platform`, or undefined where the socket is not a path of this kind (Windows). */
export const controlSocketPathLimit = (platform: NodeJS.Platform | string = process.platform): number | undefined =>
  LIMITS[platform];

/** This user's own folder for the sockets of hosts whose state folder has too long a path for them. */
export const shortSocketBase = (): string => `/tmp/doriterm-${String(process.getuid?.())}`;

/**
 * Throws unless `dir` is a folder of this user, closed to everyone else, or not there. `/tmp` is open to all users: one
 * who made the folder first could answer in this host's place.
 */
function requireOwn(dir: string): void {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat === undefined) return;
  if (stat.isDirectory() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0) return;
  throw new Error(
    `${dir} must be a folder of this user, closed to others (mode 0700), for this host's sockets; it is uid ${stat.uid}, mode ${(stat.mode & 0o777).toString(8)}`,
  );
}

/**
 * Where a host with this state folder keeps its sockets: in the state folder, or, where their path would be longer than
 * the system accepts, in a short folder of this user named after it (#3246). The host, its commands and the desktop app
 * each work it out from the state folder alone, since their environments differ.
 */
export function socketDir(stateDir: string, platform: NodeJS.Platform | string = process.platform): string {
  const limit = LIMITS[platform];
  if (limit === undefined || Buffer.byteLength(join(stateDir, CONTROL_SOCKET_NAME)) <= limit) return stateDir;
  const base = shortSocketBase();
  const dir = join(base, createHash("sha256").update(resolve(stateDir)).digest("hex").slice(0, 16));
  requireOwn(base);
  requireOwn(dir);
  return dir;
}

/** {@link socketDir}, there to listen in. */
export function openSocketDir(stateDir: string): string {
  const dir = socketDir(stateDir);
  if (dir === stateDir) return dir;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Again, now that it is there: somebody else may have been first.
  return socketDir(stateDir);
}

/** After a socket is gone: the short folder goes with the last one in it. */
export function closeSocketDir(stateDir: string): void {
  const dir = socketDir(stateDir);
  if (dir !== stateDir && existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
}

/** The control socket of a host: how the desktop app and the host's commands reach a running host. */
export const controlSocketPath = (stateDir: string): string => join(socketDir(stateDir), CONTROL_SOCKET_NAME);
