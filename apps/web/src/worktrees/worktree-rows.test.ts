import { describe, expect, test } from "bun:test";
import type { Worktree, WorktreeList } from "@doriface/protocol";
import { stateWords, worktreeRows } from "./worktree-rows.ts";

const tree = (folder: string, branch: string | null, extra: Partial<Worktree> = {}): Worktree => ({
  folder,
  branch,
  main: false,
  locked: false,
  prunable: false,
  ...extra,
});

const LIST: WorktreeList = {
  home: "/home/q",
  trees: [
    tree("/home/q/site", "main", { main: true }),
    tree("/home/q/site/.wt/feat", "feat"),
    tree("/home/q/.herdr/worktrees/site/fix", "fix"),
    tree("/srv/detached", null),
  ],
};
const CLEAN = { changed: 0, ahead: null, behind: null };

describe("worktree rows (#3209)", () => {
  test("a space shows the deepest checkout holding its folder, on the same machine only", () => {
    const spaces = [
      { id: "s-feat", dir: "/home/q/site/.wt/feat/src" },
      { id: "s-main", dir: "~/site" },
      { id: "s-remote", machine: "build-box", dir: "/home/q/.herdr/worktrees/site/fix" },
    ];
    const rows = worktreeRows(LIST, undefined, spaces, null);
    expect(rows.map((row) => row.space)).toEqual(["s-main", "s-feat", null, null]);
    expect(worktreeRows(LIST, undefined, spaces, "build-box").map((row) => row.space)).toEqual([
      null,
      null,
      "s-remote",
      null,
    ]);
  });

  test("paths read from the machine's home, and Remove is offered only for a clean linked checkout no space shows", () => {
    const states = [CLEAN, CLEAN, { changed: 2, ahead: null, behind: null }, CLEAN];
    const rows = worktreeRows(LIST, states, [{ id: "s", dir: "/home/q/site/.wt/feat" }], null);
    expect(rows.map((row) => row.path)).toEqual([
      "~/site",
      "~/site/.wt/feat",
      "~/.herdr/worktrees/site/fix",
      "/srv/detached",
    ]);
    expect(rows.map((row) => row.keep)).toEqual(["the main checkout", "open in a space", "has changes", null]);
    expect(worktreeRows(LIST, undefined, [], null)[3]?.keep).toBe("still reading");
    const locked = { home: "", trees: [tree("/a", "a", { locked: true }), tree("/b", "b", { prunable: true })] };
    expect(worktreeRows(locked, [CLEAN, CLEAN], [], null).map((row) => [row.keep, row.state])).toEqual([
      ["locked", CLEAN],
      ["its folder is gone", null],
    ]);
  });

  test("the state reads clean or changed, with commits ahead and behind only when there are some", () => {
    expect(stateWords(undefined)).toBe("");
    expect(stateWords(null)).toBe("Missing");
    expect(stateWords(CLEAN)).toBe("Clean");
    expect(stateWords({ changed: 3, ahead: 2, behind: 1 })).toBe("3 changed \u00b7 2 ahead \u00b7 1 behind");
    expect(stateWords({ changed: 0, ahead: 0, behind: 0 })).toBe("Clean");
  });
});
