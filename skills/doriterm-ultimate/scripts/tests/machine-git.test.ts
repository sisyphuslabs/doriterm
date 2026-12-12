import { afterEach, expect, test } from "bun:test";
import { gitCalls } from "../src/machine-git.ts";
import { cleanTemp, localExec, repo, temp } from "./support/local-git.ts";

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

test("a folder that is not a repository refuses as wrong_state, and an agent commit asks for a newer core", async () => {
  const git = gitCalls(localExec, {});
  expect(git.status(temp("box-git-plain-"))).rejects.toMatchObject({ kind: "wrong_state" });
  expect(git.commit(repo(), { message: "m" })).rejects.toMatchObject({
    kind: "unsupported",
    code: "needs_hc",
  });
});
