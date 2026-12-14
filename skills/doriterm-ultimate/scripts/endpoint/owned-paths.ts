import { mkdirSync, rmSync } from "node:fs";
import { rename } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ENDPOINT_FOLDER, STATE_FOLDER, WORKER_SOCKET } from "../src/bunshin/wire.ts";

export class UnsafeStateRootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeStateRootError";
  }
}

// An empty variable once turned a cleanup into a removal under a home folder: the root is checked
// before any path is built from it, and nothing outside `<root>/endpoint` is ever removed or moved.
export const checkedStateRoot = (state: string): string => {
  if (!isAbsolute(state) || basename(state) !== STATE_FOLDER) {
    throw new UnsafeStateRootError(
      `refusing state root ${JSON.stringify(state)}: it must be an absolute path ending in ${STATE_FOLDER}`,
    );
  }
  return state;
};

export const PTY_FOLDER = "pty";
export const SOCKET_NAME = /^[A-Za-z0-9._-]{1,64}$/;

export const checkedSocketsRoot = (sockets: string): string => {
  if (!isAbsolute(sockets)) {
    throw new UnsafeStateRootError(
      `refusing sockets folder ${JSON.stringify(sockets)}: it must be an absolute path`,
    );
  }
  return sockets;
};

const WORKER_SOCKET_TEMP = /^worker\.\d{1,10}\.tmp$/;

/** Where a worker binds its socket before linking it to `worker.sock`; one per process. */
export const workerSocketTemp = (sockets: string, pid: number): string =>
  join(sockets, `worker.${pid}.tmp`);

// A unix socket path is capped near 100 bytes, so the sockets folder may live outside
// `<root>/endpoint`. There it owns only `worker.sock`, a worker's `worker.<pid>.tmp` and
// `pty/<name>.sock`, nothing else.
export const isOwnedSocket = (sockets: string, path: string): boolean => {
  if (!isAbsolute(sockets)) return false;
  const within = relative(resolve(sockets), resolve(path));
  if (within === WORKER_SOCKET || WORKER_SOCKET_TEMP.test(within)) return true;
  const [folder, file, ...deeper] = within.split(sep);
  if (folder !== PTY_FOLDER || file === undefined || deeper.length > 0) return false;
  return file.endsWith(".sock") && SOCKET_NAME.test(file.slice(0, -".sock".length));
};

const inside = (folder: string, full: string): boolean => {
  const within = relative(folder, full);
  return within !== "" && !within.startsWith("..") && !isAbsolute(within);
};

export const ownedPaths = (state: string, sockets?: string) => {
  const endpoint = join(checkedStateRoot(state), ENDPOINT_FOLDER);
  const socketsRoot = sockets === undefined ? undefined : checkedSocketsRoot(sockets);
  const inEndpoint = (path: string): string => {
    const full = resolve(path);
    if (!inside(endpoint, full)) {
      throw new UnsafeStateRootError(`refusing to touch ${full}: it is not inside ${endpoint}`);
    }
    return full;
  };
  const own = (path: string): string =>
    socketsRoot !== undefined && isOwnedSocket(socketsRoot, path)
      ? resolve(path)
      : inEndpoint(path);
  return {
    endpoint,
    own,
    remove: (path: string): void => rmSync(own(path), { force: true }),
    removeTree: (path: string): void => rmSync(inEndpoint(path), { recursive: true, force: true }),
    makePtyFolder: (): string => {
      const folder = join(socketsRoot ?? endpoint, PTY_FOLDER);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      return folder;
    },
    move: async (from: string, to: string): Promise<void> => rename(own(from), own(to)),
  };
};

export type OwnedPaths = ReturnType<typeof ownedPaths>;
