// Every path this recorder writes or removes comes from here. A removal re-derives its path from
// the roots and the session name on every call and refuses anything it cannot prove is that
// session's own socket or snapshot: an empty variable once turned an rm into a home-folder
// wipe, so nothing here trusts a path handed to it.
import { unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { ENDPOINT_FOLDER, SOCKETS_ENV, STATE_FOLDER } from "../../src/bunshin/wire.ts";

export const SESSION_NAME = /^[A-Za-z0-9._-]{1,64}$/;
export const PTY_FOLDER = "pty";

export type Roots = { readonly state: string; readonly sockets: string };

export type PtyPaths = {
  readonly socketsDir: string;
  readonly socket: string;
  /** Where the socket is bound and made private before it is renamed to `socket`. */
  readonly socketTemp: string;
  readonly snapshotsDir: string;
  readonly snapshot: string;
  readonly snapshotTemp: string;
};

export class UnsafePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafePathError";
  }
}

const checkedRoot = (what: string, root: string): string => {
  const trimmed = root.length > 1 ? root.replace(/\/+$/, "") : root;
  if (trimmed === "" || !isAbsolute(trimmed) || trimmed === "/" || normalize(trimmed) !== trimmed) {
    throw new UnsafePathError(
      `refusing ${what} root ${JSON.stringify(root)}: not an absolute folder`,
    );
  }
  return trimmed;
};

const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value === "" ? undefined : value;

/** `${XDG_STATE_HOME:-$HOME/.local/state}/herdr-bunshin`, sockets in `$HERDR_BUNSHIN_SOCKETS` or `<state>/endpoint`. */
export const resolveRoots = (
  env: Readonly<Record<string, string | undefined>>,
  home: string = homedir(),
): Roots => {
  const base =
    nonEmpty(env["XDG_STATE_HOME"]) ??
    join(checkedRoot("home", nonEmpty(env["HOME"]) ?? home), ".local", "state");
  const state = checkedRoot("state", join(checkedRoot("XDG_STATE_HOME", base), STATE_FOLDER));
  const sockets = nonEmpty(env[SOCKETS_ENV]) ?? join(state, ENDPOINT_FOLDER);
  return { state, sockets: checkedRoot("sockets", sockets) };
};

export const checkSession = (session: string): string => {
  if (!SESSION_NAME.test(session) || /^\.+$/.test(session)) {
    throw new UnsafePathError(`refusing session name ${JSON.stringify(session)}`);
  }
  return session;
};

export const ptyPaths = (roots: Roots, session: string): PtyPaths => {
  const name = checkSession(session);
  const socketsDir = join(checkedRoot("sockets", roots.sockets), PTY_FOLDER);
  const snapshotsDir = join(checkedRoot("state", roots.state), ENDPOINT_FOLDER, PTY_FOLDER);
  return {
    socketsDir,
    socket: join(socketsDir, `${name}.sock`),
    socketTemp: join(socketsDir, `${name}.tmp`),
    snapshotsDir,
    snapshot: join(snapshotsDir, `${name}.json`),
    snapshotTemp: join(snapshotsDir, `${name}.json.tmp`),
  };
};

export type OwnedFile = "socket" | "socketTemp" | "snapshot" | "snapshotTemp";

export const removeOwned = (
  roots: Roots,
  session: string,
  file: OwnedFile,
  unlink: (path: string) => void = unlinkSync,
): void => {
  const paths = ptyPaths(roots, session);
  try {
    unlink(paths[file]);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
  }
};
