import type { HcConnection } from "@doriface/client";
import {
  parseWorktrees,
  parseWorktreeStates,
  worktreeAddArgv,
  worktreeRemoveArgv,
  worktreesArgv,
  worktreeStatesArgv,
  type WorktreeList,
  type WorktreeState,
  messageOf,
} from "@doriface/protocol";
import { useCallback, useEffect, useState } from "react";
import { run, type GitRead } from "../changes/read-changes.ts";

const mapped = <A, B>(read: GitRead<A>, f: (value: A) => B): GitRead<B> =>
  read.kind === "read" ? { kind: "read", value: f(read.value) } : read;

export const addWorktree = async (connection: HcConnection, folder: string, branch: string, on: string | null) =>
  settled(run(connection, worktreeAddArgv(folder, branch), on));

export const removeWorktree = async (connection: HcConnection, folder: string, path: string, on: string | null) =>
  mapped(await settled(run(connection, worktreeRemoveArgv(folder, path), on)), () => null);

export type WorktreesShown = GitRead<WorktreeList> | "reading";

export interface Worktrees {
  readonly shown: WorktreesShown;
  /** Each checkout's state in the list's order; undefined until read, so the list shows first. */
  readonly states: readonly (WorktreeState | null)[] | undefined;
  readonly reread: () => void;
}

/** The read, or a call that threw (the connection dropped) as a refusal saying why. */
async function settled<T>(read: Promise<GitRead<T>>): Promise<GitRead<T>> {
  try {
    return await read;
  } catch (error) {
    return { kind: "refused", reason: messageOf(error) };
  }
}

/** The checkouts of the repository holding `folder` on its machine, then their states, read again on `reread`. */
export function useWorktrees(connection: HcConnection, folder: string, on: string | null): Worktrees {
  // States are positional. A new list must never inherit the old list's clean rows.
  const [snapshot, setSnapshot] = useState<Pick<Worktrees, "shown" | "states">>({
    shown: "reading",
    states: undefined,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    const read = async () => {
      const reply = await settled(run(connection, worktreesArgv(folder), on));
      if (current) {
        const list = mapped(reply, parseWorktrees);
        setSnapshot({ shown: list, states: undefined });
        if (list.kind !== "read") return;
        const folders = list.value.trees.map((tree) => tree.folder);
        const done = await settled(run(connection, worktreeStatesArgv(folders), on));
        if (current) {
          const states = done.kind === "read" ? parseWorktreeStates(done.value) : folders.map(() => null);
          setSnapshot({ shown: list, states });
        }
      }
    };
    void read();
    return () => {
      current = false;
    };
  }, [connection, folder, on, attempt]);
  const reread = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...snapshot, reread };
}
