import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type OwnedFile,
  ptyPaths,
  removeOwned,
  resolveRoots,
  type Roots,
  UnsafePathError,
} from "../endpoint/pty/paths.ts";
import { scratchDir } from "./support/scratch.ts";

const unsafe = (run: () => unknown): UnsafePathError => {
  try {
    run();
  } catch (error) {
    if (error instanceof UnsafePathError) return error;
    throw error;
  }
  throw new Error("nothing was refused");
};

describe("roots are resolved once and must be absolute", () => {
  test("XDG_STATE_HOME, then HOME, decide the state root; the sockets env moves the sockets", () => {
    expect(resolveRoots({ XDG_STATE_HOME: "/s" }, "/h")).toEqual({
      state: "/s/herdr-bunshin",
      sockets: "/s/herdr-bunshin/endpoint",
    });
    expect(resolveRoots({ HOME: "/h", HERDR_BUNSHIN_SOCKETS: "/k" }, "/x")).toEqual({
      state: "/h/.local/state/herdr-bunshin",
      sockets: "/k",
    });
  });

  test("an empty home, a relative root or a root with dot-dot is refused", () => {
    unsafe(() => resolveRoots({ HOME: "" }, ""));
    unsafe(() => resolveRoots({ XDG_STATE_HOME: "state" }, "/h"));
    unsafe(() => resolveRoots({ HOME: "/h", HERDR_BUNSHIN_SOCKETS: "socks" }, "/h"));
    unsafe(() => resolveRoots({ XDG_STATE_HOME: "/a/../b" }, "/h"));
  });

  test("a session name outside [A-Za-z0-9._-]{1,64} never reaches a path", () => {
    const roots = { state: "/s", sockets: "/k" };
    for (const name of ["", ".", "..", "a/b", "../x", "a b", "x".repeat(65)]) {
      unsafe(() => ptyPaths(roots, name));
    }
    expect(ptyPaths(roots, "dev.1_a-b").socket).toBe("/k/pty/dev.1_a-b.sock");
  });
});

const BAD_ROOTS: readonly Roots[] = [
  { state: "", sockets: "" },
  { state: "relative", sockets: "relative" },
  { state: "/", sockets: "/" },
  { state: "/s/../..", sockets: "/k/../.." },
];

for (const site of ["socket", "socketTemp", "snapshotTemp"] satisfies OwnedFile[]) {
  describe(`removing the session's ${site}`, () => {
    test("an empty or unexpected root is refused before anything is deleted", () => {
      for (const roots of BAD_ROOTS) {
        const unlinked: string[] = [];
        unsafe(() => removeOwned(roots, "s1", site, (path) => unlinked.push(path)));
        expect(unlinked).toEqual([]);
      }
    });

    test("an unexpected session name is refused before anything is deleted", () => {
      const unlinked: string[] = [];
      unsafe(() =>
        removeOwned({ state: "/s", sockets: "/k" }, "..", site, (p) => unlinked.push(p)),
      );
      unsafe(() => removeOwned({ state: "/s", sockets: "/k" }, "", site, (p) => unlinked.push(p)));
      expect(unlinked).toEqual([]);
    });

    test("only that one file goes; its neighbours and folder stay", () => {
      const root = scratchDir();
      const roots = { state: join(root, "state"), sockets: join(root, "socks") };
      const paths = ptyPaths(roots, "s1");
      mkdirSync(paths.socketsDir, { recursive: true });
      mkdirSync(paths.snapshotsDir, { recursive: true });
      const target = paths[site];
      const folder = site === "snapshotTemp" ? paths.snapshotsDir : paths.socketsDir;
      const neighbour = join(folder, "s2.sock");
      writeFileSync(target, "x");
      writeFileSync(neighbour, "y");
      removeOwned(roots, "s1", site);
      removeOwned(roots, "s1", site);
      expect(existsSync(target)).toBe(false);
      expect(existsSync(neighbour)).toBe(true);
    });
  });
}
