import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitRunner } from "./git-run.ts";
import { readGitFacts } from "./git-read.ts";
import { type GitFixture, gitFixture } from "./testing/git-fixture.ts";

let fx: GitFixture;
afterEach(() => fx.dispose());

const read = (dir: string) => readGitFacts(dir, gitRunner(10_000, fx.env), new Map(), fx.env);

/** A git-lfs stand-in that records each run and passes the bytes through, as clean and smudge do for a small file. */
const fakeLfs = (): string => fx.tool("git-lfs", `echo "git-lfs $*" >> ${fx.marker}; exec cat`);

function lfsRepo(scope: "global" | "local"): string {
  fakeLfs();
  const set = (dir: string, key: string, value: string) =>
    scope === "global" ? fx.git(dir, "config", "--global", key, value) : fx.git(dir, "config", key, value);
  if (scope === "global") {
    set(fx.root, "filter.lfs.clean", "git-lfs clean -- %f");
    set(fx.root, "filter.lfs.smudge", "git-lfs smudge -- %f");
  }
  const dir = fx.repo("r", "* filter=lfs\n");
  if (scope === "local") {
    set(dir, "filter.lfs.clean", "git-lfs clean -- %f");
    set(dir, "filter.lfs.smudge", "git-lfs smudge -- %f");
  }
  fx.statDirty(join(dir, "f"));
  writeFileSync(fx.marker, "");
  return dir;
}

describe("the automatic git read keeps reporting the same facts", () => {
  test("a plain repository's touched file is not a change", async () => {
    fx = gitFixture("gf-plain");
    const dir = fx.repo("r");
    fx.statDirty(join(dir, "f"));
    expect(await read(dir)).toMatchObject({ branch: "main", dirty: false });
  });

  test("git-lfs from the user's global config still runs, and a touched file is not a change", async () => {
    fx = gitFixture("gf-lfs-global");
    const dir = lfsRepo("global");
    expect(await read(dir)).toMatchObject({ dirty: false });
    expect(fx.ran()).toContain("git-lfs clean");
  });

  test("git-lfs set up in the repository itself (git lfs install --local) still runs", async () => {
    fx = gitFixture("gf-lfs-local");
    const dir = lfsRepo("local");
    expect(await read(dir)).toMatchObject({ dirty: false });
    expect(fx.ran()).toContain("git-lfs clean");
  });

  test("git-crypt set up by absolute path runs as the git-crypt on PATH", async () => {
    fx = gitFixture("gf-crypt");
    fx.tool("git-crypt", `echo "git-crypt $*" >> ${fx.marker}; exec cat`);
    const dir = fx.repo("r", "* filter=git-crypt\n");
    fx.git(dir, "config", "filter.git-crypt.clean", '"/some/old/path/git-crypt" clean');
    fx.git(dir, "config", "filter.git-crypt.smudge", '"/some/old/path/git-crypt" smudge');
    fx.statDirty(join(dir, "f"));
    expect(await read(dir)).toMatchObject({ dirty: false });
    expect(fx.ran()).toContain("git-crypt clean");
  });

  test("a real edit to an LFS file is a change", async () => {
    fx = gitFixture("gf-lfs-edit");
    const dir = lfsRepo("global");
    writeFileSync(join(dir, "f"), "edited\n");
    expect(await read(dir)).toMatchObject({ dirty: true });
  });

  test("an untracked file inside a submodule is a change", async () => {
    fx = gitFixture("gf-sub");
    const sub = fx.repo("sub");
    const top = fx.repo("top");
    fx.git(top, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "s");
    fx.git(top, "commit", "-q", "-m", "submodule");
    expect(await read(top)).toMatchObject({ dirty: false });
    writeFileSync(join(top, "s", "new"), "x\n");
    expect(await read(top)).toMatchObject({ dirty: true });
  });
});
