import { afterEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rawOf } from "../src/json.ts";
import { gitCalls, parseStatus } from "../src/machine-git.ts";
import type { Rpc } from "../src/rpc.ts";
import { cleanTemp, git as run, localExec, repo, temp } from "./support/local-git.ts";

afterEach(cleanTemp);

test("status, diff and worktrees read a folder's git through machine.exec", async () => {
  const dir = repo();
  const git = gitCalls(localExec, {});
  expect(await git.status(dir)).toEqual({
    branch: "main",
    ahead: 0,
    behind: 0,
    root: dir,
    files: [
      { path: "a.ts", status: "M", added: 1, removed: 1 },
      { path: "b.md", status: "?", added: 1, removed: 0 },
    ],
  });
  expect(await git.diff(dir, { path: "a.ts" })).toContain("+y");
  expect((await git.worktrees.list(dir)).map((w) => w.main)).toEqual([true]);
});

const LINES = Array.from({ length: 40 }, (_, at) => `line ${at}\n`).join("");

test("status counts lines of renamed, staged and untracked files, from any folder, whatever their names", async () => {
  const dir = repo();
  mkdirSync(join(dir, "pkg"));
  writeFileSync(join(dir, "old.ts"), LINES);
  run(dir, "add", "old.ts");
  run(dir, "commit", "-q", "-m", "old");
  run(dir, "mv", "old.ts", "new.ts");
  writeFileSync(join(dir, "new.ts"), `${LINES}one\ntwo\n`);
  for (const name of ["-n", "two\nlines", "3 total", "a:1"])
    writeFileSync(join(dir, "pkg", name), "a\nb\n");
  const git = gitCalls(localExec, {});

  const status = await git.status(dir);

  expect(status.files.map((file) => [file.path, file.status, file.added])).toEqual([
    ["a.ts", "M", 1],
    ["new.ts", "R", 2],
    ["b.md", "?", 1],
    ["pkg/-n", "?", 2],
    ["pkg/3 total", "?", 2],
    ["pkg/a:1", "?", 2],
    ["pkg/two\nlines", "?", 2],
  ]);
  expect(await git.status(join(dir, "pkg"))).toEqual(status);
});

const STATUS_ROWS = "?? -\0?? a:1\0?? b\nc\0?? gone\0?? z\0";
test.each([
  ["GNU's", "(standard input)\x000\nnew.ts\x009\na:1\x003\nb\nc\x004\nz\x005\n"],
  ["macOS's", "(standard input):0\nnew.ts:9\na:1:3\nb\nc:4\nz:5\n"],
])("a row %s grep cannot give, or gives for another file, costs no other count", (_, counts) => {
  const parsed = parseStatus(`/r\n## main\0${STATUS_ROWS}\0--\0\0--\0${counts}`);

  expect(parsed.files.map((file) => [file.path, file.added])).toEqual([
    ["-", 0],
    ["a:1", 3],
    ["b\nc", 4],
    ["gone", 0],
    ["z", 5],
  ]);
});

test("diff is git's own, whatever diff tool the person set", async () => {
  const dir = repo();
  run(dir, "config", "diff.external", "echo TOOL");
  const git = gitCalls(localExec, {});

  const diffs = await Promise.all(["a.ts", "b.md"].map((path) => git.diff(dir, { path })));

  expect(diffs.map((diff) => [diff.includes("@@"), diff.includes("TOOL")])).toEqual([
    [true, false],
    [true, false],
  ]);
});

test("every file status lists can be diffed, from any folder and before the first commit", async () => {
  const dir = repo();
  mkdirSync(join(dir, "pkg"));
  rmSync(join(dir, "a.ts"));
  run(dir, "add", "-A", "a.ts");
  const fresh = temp("box-git-fresh-");
  run(fresh, "init", "-q", "-b", "main");
  writeFileSync(join(fresh, "x.ts"), "1\n");
  run(fresh, "add", "-A");
  const git = gitCalls(localExec, {});

  expect(await git.diff(join(dir, "pkg"), { path: "a.ts" })).toContain("-x");
  expect(await git.diff(join(dir, "pkg"), { path: "b.md" })).toContain("+new");
  expect((await git.status(fresh)).files).toEqual([
    { path: "x.ts", status: "A", added: 1, removed: 0 },
  ]);
  expect(await git.diff(fresh, { path: "x.ts" })).toContain("+1");
});

test("a git failure says what git said, and an answer cut by the reply limit is refused", async () => {
  const dir = repo();
  const cut: Rpc = async (method, params) =>
    method === "machine.exec"
      ? { ...rawOf(await localExec(method, params)), truncated: true }
      : localExec(method, params);

  await expect(gitCalls(localExec, {}).stage(dir, ["typo.ts"])).rejects.toMatchObject({
    kind: "failed",
    message: expect.stringContaining("'typo.ts' did not match any files"),
  });
  await expect(gitCalls(cut, {}).diff(dir, { path: "a.ts" })).rejects.toMatchObject({
    kind: "too_large",
  });
});

test("a folder that is not a repository refuses as wrong_state, and an agent commit asks for a newer core", async () => {
  const git = gitCalls(localExec, {});
  await expect(git.status(temp("box-git-plain-"))).rejects.toMatchObject({ kind: "wrong_state" });
  await expect(git.commit(repo(), { message: "m" })).rejects.toMatchObject({
    kind: "unsupported",
    code: "needs_hc",
  });
});
