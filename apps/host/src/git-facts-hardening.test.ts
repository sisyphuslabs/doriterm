import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitRunner } from "./git-run.ts";
import { readGitFacts } from "./git-read.ts";
import { type GitFixture, gitFixture } from "./testing/git-fixture.ts";

let fx: GitFixture;
afterEach(() => fx.dispose());

const read = (dir: string) => readGitFacts(dir, gitRunner(10_000, fx.env), new Map(), fx.env);

/** A repository whose committed `f` is selected by `driver` and whose own config names `key` as a recording program. */
function repoWithOwnFilter(driver: string, key: string): string {
  const dir = fx.repo("r", `* filter=${driver}\n`);
  fx.git(dir, "config", `filter.${driver}.${key}`, fx.recorder("repo-filter"));
  fx.statDirty(join(dir, "f"));
  return dir;
}

describe("the automatic git read runs no program a repository's own config names", () => {
  test("a clean filter in .git/config does not run, and the facts are still read", async () => {
    fx = gitFixture("gh-clean");
    const dir = repoWithOwnFilter("x", "clean");
    expect(await read(dir)).toMatchObject({ branch: "main", dirty: false });
    expect(fx.ran()).toBe("");
  });

  test("a required long-running filter process does not run, and the facts are still read", async () => {
    fx = gitFixture("gh-process");
    const dir = repoWithOwnFilter("x", "process");
    fx.git(dir, "config", "filter.x.required", "true");
    expect(await read(dir)).toMatchObject({ branch: "main" });
    expect(fx.ran()).toBe("");
  });

  test("a driver whose name holds '=' does not run either", async () => {
    fx = gitFixture("gh-equals");
    const dir = repoWithOwnFilter("a=b", "clean");
    expect(await read(dir)).toMatchObject({ branch: "main" });
    expect(fx.ran()).toBe("");
  });

  test("git-crypt configured by a path that is not on PATH does not run that path", async () => {
    fx = gitFixture("gh-crypt-missing");
    const elsewhere = join(fx.root, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "git-crypt"), `#!/bin/sh\necho configured-path >> ${fx.marker}\nexec cat\n`, {
      mode: 0o755,
    });
    const dir = fx.repo("r", "* filter=git-crypt\n");
    fx.git(dir, "config", "filter.git-crypt.clean", `"${join(elsewhere, "git-crypt")}" clean`);
    fx.statDirty(join(dir, "f"));
    expect(await read(dir)).toMatchObject({ branch: "main" });
    expect(fx.ran()).toBe("");
  });

  test("a filter a populated submodule's own config names does not run", async () => {
    fx = gitFixture("gh-sub");
    const sub = fx.repo("sub", "* filter=x\n");
    const top = fx.repo("top");
    fx.git(top, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "s");
    fx.git(top, "commit", "-q", "-m", "submodule");
    fx.git(join(top, "s"), "config", "filter.x.clean", fx.recorder("submodule-filter"));
    fx.statDirty(join(top, "s", "f"));
    expect(await read(top)).toMatchObject({ branch: "main" });
    expect(fx.ran()).toBe("");
  });

  test("a filter defined in a file the repository's config includes does not run", async () => {
    fx = gitFixture("gh-include");
    const dir = fx.repo("r", "* filter=x\n");
    fx.git(dir, "config", "-f", "extra.cfg", "filter.x.clean", fx.recorder("included-filter"));
    fx.git(dir, "config", "include.path", "../extra.cfg");
    fx.statDirty(join(dir, "f"));
    expect(await read(dir)).toMatchObject({ branch: "main" });
    expect(fx.ran()).toBe("");
  });

  test("an LFS extension the repository's config names does not run through the user's own git-lfs", async () => {
    fx = gitFixture("gh-lfs-ext");
    // The stand-in runs a configured extension's clean command, as git-lfs does.
    fx.tool(
      "git-lfs",
      `echo "git-lfs $*" >> ${fx.marker}; ext=$(git config --get lfs.extension.e.clean); [ -n "$ext" ] && sh -c "$ext" </dev/null; exec cat`,
    );
    fx.git(fx.root, "config", "--global", "filter.lfs.clean", "git-lfs clean -- %f");
    fx.git(fx.root, "config", "--global", "filter.lfs.smudge", "git-lfs smudge -- %f");
    const dir = fx.repo("r", "* filter=lfs\n");
    fx.git(dir, "config", "lfs.extension.e.clean", `sh -c 'echo extension >> ${fx.marker}'`);
    fx.statDirty(join(dir, "f"));
    writeFileSync(fx.marker, "");
    expect(await read(dir)).toMatchObject({ branch: "main" });
    expect(fx.ran()).not.toContain("extension");
  });

  test("hooks, an external diff, a textconv driver and a pager are not consulted", async () => {
    fx = gitFixture("gh-unused");
    const dir = fx.repo("r", "* diff=x\n");
    const hooks = join(dir, "hooks");
    mkdirSync(hooks);
    writeFileSync(join(hooks, "post-index-change"), `#!/bin/sh\necho hook >> ${fx.marker}\n`, { mode: 0o755 });
    fx.git(dir, "config", "core.hooksPath", hooks);
    fx.git(dir, "config", "diff.external", fx.recorder("external-diff"));
    fx.git(dir, "config", "diff.x.textconv", fx.recorder("textconv"));
    fx.git(dir, "config", "core.pager", fx.recorder("pager"));
    writeFileSync(join(dir, "f"), "changed\n");
    expect(await read(dir)).toMatchObject({ dirty: true });
    expect(fx.ran()).toBe("");
  });

  test("a partial clone's transport command does not run for a staged rename", async () => {
    fx = gitFixture("gh-partial");
    const dir = fx.repo("r");
    fx.git(dir, "config", "core.repositoryformatversion", "1");
    fx.git(dir, "config", "extensions.partialClone", "origin");
    fx.git(dir, "config", "remote.origin.url", "ssh://example.invalid/r");
    fx.git(dir, "config", "remote.origin.promisor", "true");
    fx.git(dir, "config", "core.sshCommand", fx.recorder("transport"));
    fx.git(dir, "mv", "f", "g");
    expect(await read(dir)).toMatchObject({ dirty: true });
    expect(fx.ran()).toBe("");
  });
});
