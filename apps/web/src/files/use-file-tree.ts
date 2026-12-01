import type { HcConnection } from "@doriface/client";
import type { GitMarks } from "@doriface/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { emptyTree, followExpanded, toggled, type TreeState, withFolder } from "./file-tree.ts";
import { readFolder, readMarks } from "./read-folder.ts";

const join = (root: string, path: string): string =>
  path === "" ? root : `${root.endsWith("/") ? root : `${root}/`}${path}`;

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
  connection: HcConnection,
  root: string,
  on: string | null,
  expanded: readonly string[] = [],
): FileTree {
  const [state, setState] = useState<TreeState>(emptyTree);
  const [marks, setMarks] = useState<GitMarks | null>(null);
  const live = useRef(0);
  const current = useRef(state);
  current.current = state;

  const load = useCallback(
    (path: string) => {
      const run = live.current;
      readFolder(connection, join(root, path), on).then(
        (read) => run === live.current && setState((before) => withFolder(before, path, read)),
        (error: unknown) =>
          run === live.current &&
          setState((before) =>
            withFolder(before, path, {
              phase: "failed",
              reason: error instanceof Error ? error.message : String(error),
            }),
          ),
      );
    },
    [connection, root, on],
  );

  useEffect(() => {
    live.current += 1;
    const run = live.current;
    const tree = emptyTree();
    setState({
      open: new Set(["", ...expanded]),
      folders: new Map([...tree.folders, ...expanded.map((path) => [path, { phase: "reading" as const }] as const)]),
    });
    setMarks(null);
    load("");
    for (const path of expanded) load(path);
    readMarks(connection, root, on).then(
      (read) => run === live.current && setMarks(read),
      () => run === live.current && setMarks(null),
    );
    // The saved folders seed a fresh tree only; later toggles are this tree's own, so they are not a dependency.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, root, on, load]);

  // An agent or another device changes `expanded` in the space's inspector state (dt.files.expand / collapse): the tree
  // on screen opens and closes what changed since the last value. Only the change is applied, so the person's own toggle,
  // which this tree already shows when its write comes back, changes nothing.
  const followed = useRef(expanded);
  useEffect(() => {
    const change = followExpanded(current.current, followed.current, expanded);
    followed.current = expanded;
    if (change === null) return;
    setState(change.state);
    for (const path of change.unread) load(path);
  }, [expanded, load]);

  const toggle = useCallback(
    (path: string) => {
      const unread = !current.current.folders.has(path);
      setState((before) => toggled(before, path));
      if (unread) load(path);
    },
    [load],
  );

  const retry = useCallback(
    (path: string) => {
      setState((before) => withFolder(before, path, { phase: "reading" }));
      load(path);
    },
    [load],
  );

  const refresh = useCallback(() => {
    const run = live.current;
    for (const path of current.current.open) load(path);
    readMarks(connection, root, on).then(
      (read) => run === live.current && setMarks(read),
      () => run === live.current && setMarks(null),
    );
  }, [connection, root, on, load]);

  const base = marks === null ? "" : relativeTo(marks.top, root);
  return { state, marks, base, toggle, retry, refresh };
}

/** A folder's path from its repository top (`top`), "" at the top or outside it: what marks are looked up by. */
export const relativeTo = (top: string, root: string): string => {
  const clean = root.replace(/\/+$/, "");
  return clean === top ? "" : clean.startsWith(`${top}/`) ? clean.slice(top.length + 1) : "";
};
