// Final snapshots outlive their recorders; this keeps them from piling up. Like
// endpoint/pty/paths.ts, a removal re-derives its path from the roots and a checked session name on
// every call, and never trusts a name it listed.
import { readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { ENDPOINT_FOLDER } from "../src/bunshin/wire.ts";
import type { Clock } from "./clock.ts";
import { COMMAND_STATES } from "./pty/lifecycle.ts";
import { checkSession, PTY_FOLDER, ptyPaths, type Roots, UnsafePathError } from "./pty/paths.ts";
import type { Dial } from "./terminal-ops-reply.ts";

export const SNAPSHOT_RETENTION_MS = 86_400_000;
const SUFFIX = ".json";

export type PruneIo = {
  readonly list: (folder: string) => readonly string[];
  /** Epoch milliseconds of the last change, or `undefined` when the file is gone. */
  readonly modifiedMs: (path: string) => number | undefined;
  readonly unlink: (path: string) => void;
};

const absent = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

export const realPruneIo: PruneIo = {
  list: (folder) => {
    try {
      return readdirSync(folder);
    } catch (error) {
      if (absent(error)) return [];
      throw error;
    }
  },
  modifiedMs: (path) => {
    try {
      return statSync(path).mtimeMs;
    } catch (error) {
      if (absent(error)) return undefined;
      throw error;
    }
  },
  unlink: unlinkSync,
};

/** Removes `<state>/endpoint/pty/<session>.json` and nothing else. */
export const removeSnapshot = (
  roots: Roots,
  session: string,
  unlink: PruneIo["unlink"] = unlinkSync,
): void => {
  const path = ptyPaths(roots, session).snapshot;
  try {
    unlink(path);
  } catch (error) {
    if (!absent(error)) throw error;
  }
};

const sessionOf = (entry: string): string | undefined => {
  if (!entry.endsWith(SUFFIX)) return undefined;
  try {
    return checkSession(entry.slice(0, -SUFFIX.length));
  } catch (error) {
    if (error instanceof UnsafePathError) return undefined;
    throw error;
  }
};

// A recorder that answers, or whose socket gives no clean "nothing here", keeps its snapshot.
const silent = async (dial: Dial, session: string): Promise<boolean> => {
  try {
    return (await dial(session, { kind: "frame", until: COMMAND_STATES })) === undefined;
  } catch {
    return false;
  }
};

/** Removes final snapshots older than 24 hours whose recorder no longer answers; names them. */
export const pruneSnapshots = async (
  roots: Roots,
  clock: Clock,
  dial: Dial,
  io: PruneIo = realPruneIo,
): Promise<readonly string[]> => {
  const removed: string[] = [];
  for (const entry of io.list(join(roots.state, ENDPOINT_FOLDER, PTY_FOLDER))) {
    const session = sessionOf(entry);
    if (session === undefined) continue;
    const modified = io.modifiedMs(ptyPaths(roots, session).snapshot);
    if (modified === undefined || clock.now() - modified <= SNAPSHOT_RETENTION_MS) continue;
    if (!(await silent(dial, session))) continue;
    removeSnapshot(roots, session, io.unlink);
    removed.push(session);
  }
  return removed;
};
