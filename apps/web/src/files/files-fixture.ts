import type { DirEntry, GitMarks } from "@doriface/protocol";
import type { FolderRead, TreeState } from "./file-tree.ts";
import type { FileTree } from "./use-file-tree.ts";

const dir = (name: string): DirEntry => ({ kind: "dir", name });
const file = (name: string): DirEntry => ({ kind: "file", name });
const read = (entries: readonly DirEntry[]): FolderRead => ({ phase: "read", entries, limited: false });

const MARKS: GitMarks = {
  top: "/home/dev/website",
  marks: new Map([
    ["src/deploy.ts", "M"],
    ["package.json", "M"],
  ]),
};

const noop = () => {};

/** A tree as the mockups show it (screens 1 and 9), for the harness route and the screen captures. */
export function fixtureTree(open: readonly string[], phase: "read" | "reading" | "failed" = "read"): FileTree {
  const root: FolderRead =
    phase === "read"
      ? read([dir("src"), dir("docs"), file("spec.pdf"), file("package.json"), file("README.md")])
      : phase === "reading"
        ? { phase: "reading" }
        : { phase: "failed", reason: "build-box is not connected" };
  const state: TreeState = {
    folders: new Map([
      ["", root],
      ["src", read([file("deploy.ts"), file("routes.ts"), file("hero.png")])],
      ["docs", read([file("guide.md")])],
    ]),
    open: new Set(["", ...open]),
  };
  return { state, marks: MARKS, base: "", toggle: noop, retry: noop, refresh: noop };
}

/** The phone's folder in screen 9, which lists hero.png at the top level. */
export function fixturePhoneTree(): FileTree {
  const tree = fixtureTree([]);
  const folders = new Map(tree.state.folders).set(
    "",
    read([dir("src"), dir("docs"), file("spec.pdf"), file("hero.png"), file("package.json"), file("README.md")]),
  );
  return { ...tree, state: { ...tree.state, folders } };
}
