import type { GitMarks } from "@doriface/protocol";
import { useCommittedRef } from "@doriface/ui";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { emptyTree, followExpanded, toggled, type TreeState, withFolder } from "./file-tree.ts";
import { type FolderConnection, readFolder, readMarks } from "./read-folder.ts";

const EMPTY_PATHS: readonly string[] = [];

const join = (root: string, path: string): string =>
  path === "" ? root : `${root.endsWith("/") ? root : `${root}/`}${path}`;

interface TreeTarget {
  readonly connection: FolderConnection;
  readonly root: string;
  readonly on: string | null;
}

const sameTarget = (a: TreeTarget, b: TreeTarget): boolean =>
  a.connection === b.connection && a.root === b.root && a.on === b.on;

const seedTree = (expanded: readonly string[]): TreeState => {
  const tree = emptyTree();
  if (expanded.length === 0) return tree;
  return {
    open: new Set(["", ...expanded]),
    folders: new Map([...tree.folders, ...expanded.map((path) => [path, { phase: "reading" as const }] as const)]),
  };
};

export interface FileTree {
  readonly state: TreeState;
  readonly marks: GitMarks | null;
  /** The root's path relative to the repository top, to look marks up by ("" at the top). */
  readonly base: string;
  readonly toggle: (path: string) => void;
  readonly retry: (path: string) => void;
  /** Reads every open folder and the marks again, keeping what is open. */
  readonly refresh: () => void;
}

/** A folder's lazy tree on its machine: the root reads at once, a folder when it is first opened. */
export function useFileTree(
  connection: FolderConnection,
  root: string,
  on: string | null,
  expanded: readonly string[] = EMPTY_PATHS,
  homes: readonly string[] = EMPTY_PATHS,
): FileTree {
  const [bundle, setBundle] = useState<{
    readonly target: TreeTarget;
    readonly state: TreeState;
    readonly marks: GitMarks | null;
  }>(() => ({
    target: { connection, root, on },
    state: seedTree(expanded),
    marks: null,
  }));

  const target: TreeTarget = { connection, root, on };
  const matched = sameTarget(bundle.target, target);
  const state = matched ? bundle.state : seedTree(expanded);
  const marks = matched ? bundle.marks : null;

  const live = useRef(0);
  const current = useCommittedRef(state);
  const initialExpansion = useEffectEvent(() => expanded);
  const followed = useRef(expanded);
  const followedTarget = useRef<TreeTarget>(target);

  const load = useCallback(
    (path: string, run: number) => {
      const requestTarget: TreeTarget = { connection, root, on };
      void readFolder(connection, join(root, path), on).then(
        (read) => {
          if (run === live.current) {
            setBundle((before) =>
              sameTarget(before.target, requestTarget)
                ? { ...before, state: withFolder(before.state, path, read) }
                : before,
            );
          }
          return undefined;
        },
        (error: unknown) => {
          if (run === live.current) {
            const failed = {
              phase: "failed" as const,
              reason: error instanceof Error ? error.message : String(error),
            };
            setBundle((before) =>
              sameTarget(before.target, requestTarget)
                ? { ...before, state: withFolder(before.state, path, failed) }
                : before,
            );
          }
          return undefined;
        },
      );
    },
    [connection, root, on],
  );

  useEffect(() => {
    live.current += 1;
    const run = live.current;
    const requestTarget: TreeTarget = { connection, root, on };
    const initial = initialExpansion();
    const seeded = seedTree(initial);
    current.current = seeded;
    followed.current = initial;
    followedTarget.current = requestTarget;
    setBundle({ target: requestTarget, state: seeded, marks: null });
    load("", run);
    for (const path of initial) load(path, run);
    void readMarks(connection, root, on).then(
      (read) => {
        if (run === live.current) {
          setBundle((before) => (sameTarget(before.target, requestTarget) ? { ...before, marks: read } : before));
        }
        return undefined;
      },
      () => {
        if (run === live.current) {
          setBundle((before) => (sameTarget(before.target, requestTarget) ? { ...before, marks: null } : before));
        }
        return undefined;
      },
    );
    return () => {
      live.current += 1;
    };
  }, [connection, root, on, current, load]);

  // An agent or another device changes `expanded` in the space's inspector state (dt.files.expand / collapse): the tree
  // on screen opens and closes what changed since the last value. Only the change is applied, so the person's own toggle,
  // which this tree already shows when its write comes back, changes nothing.
  useEffect(() => {
    const requestTarget: TreeTarget = { connection, root, on };
    if (!sameTarget(followedTarget.current, requestTarget)) {
      followedTarget.current = requestTarget;
      followed.current = expanded;
      return;
    }
    const change = followExpanded(current.current, followed.current, expanded);
    followed.current = expanded;
    if (change === null) return;
    current.current = change.state;
    const run = live.current;
    setBundle((before) => (sameTarget(before.target, requestTarget) ? { ...before, state: change.state } : before));
    for (const path of change.unread) load(path, run);
  }, [connection, root, on, current, expanded, load]);

  const toggle = useCallback(
    (path: string) => {
      const run = live.current;
      const requestTarget: TreeTarget = { connection, root, on };
      const unread = !current.current.folders.has(path);
      setBundle((before) =>
        sameTarget(before.target, requestTarget) ? { ...before, state: toggled(before.state, path) } : before,
      );
      if (unread) load(path, run);
    },
    [connection, root, on, current, load],
  );

  const retry = useCallback(
    (path: string) => {
      const run = live.current;
      const requestTarget: TreeTarget = { connection, root, on };
      setBundle((before) =>
        sameTarget(before.target, requestTarget)
          ? { ...before, state: withFolder(before.state, path, { phase: "reading" }) }
          : before,
      );
      load(path, run);
    },
    [connection, root, on, load],
  );

  const refresh = useCallback(() => {
    const run = live.current;
    const requestTarget: TreeTarget = { connection, root, on };
    for (const path of current.current.open) load(path, run);
    void readMarks(connection, root, on).then(
      (read) => {
        if (run === live.current) {
          setBundle((before) => (sameTarget(before.target, requestTarget) ? { ...before, marks: read } : before));
        }
        return undefined;
      },
      () => {
        if (run === live.current) {
          setBundle((before) => (sameTarget(before.target, requestTarget) ? { ...before, marks: null } : before));
        }
        return undefined;
      },
    );
  }, [connection, root, on, current, load]);

  const base = marks === null ? "" : relativeTo(marks.top, root, homes);
  return { state, marks, base, toggle, retry, refresh };
}

/** A folder's path from its repository top (`top`), "" at the top or outside it: what marks are looked up by. */
export const relativeTo = (top: string, root: string, homes: readonly string[] = EMPTY_PATHS): string => {
  const clean = root.replace(/\/+$/, "");
  const candidates =
    clean === "~" || clean.startsWith("~/")
      ? [
          clean,
          ...homes
            .map((home) => home.replace(/\/+$/, ""))
            .filter((home) => home !== "" && home.startsWith("/"))
            .map((home) => (clean === "~" ? home : `${home}/${clean.slice(2)}`)),
        ]
      : [clean];
  for (const candidate of candidates) {
    if (candidate === top) return "";
    if (candidate.startsWith(`${top}/`)) return candidate.slice(top.length + 1);
  }
  return "";
};
