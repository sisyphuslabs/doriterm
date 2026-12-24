import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitCalls } from "../src/machine-git.ts";
import type { Rpc } from "../src/rpc.ts";
import { cleanTemp, git, localExec, repo, temp } from "./support/local-git.ts";

afterEach(cleanTemp);

const staged = (dir: string): string => git(dir, "diff", "--cached", "--name-only").trim();

test("without hc's git methods, stage and unstage run git through machine.exec", async () => {
  const dir = repo();
  const box = gitCalls(localExec, {});
  await box.stage(dir, ["a.ts", "b.md"]);
  expect(staged(dir)).toBe("a.ts\nb.md");
  await box.unstage(dir, ["b.md"]);
  expect(staged(dir)).toBe("a.ts");
  expect((await box.status(dir)).files.map((file) => file.path)).toEqual(["a.ts", "b.md"]);
});

test("discard keeps what it drops in a ref and leaves the person's own stash alone", async () => {
  const dir = repo();
  git(dir, "stash", "push", "-q", "--", "a.ts");
  const theirs = git(dir, "rev-parse", "refs/stash").trim();
  const box = gitCalls(localExec, {});
  expect(await box.discard(dir, ["a.ts"])).toEqual({ saved: null });
  const dropped = await box.discard(dir, ["b.md"]);
  expect(dropped.saved).toMatch(/^refs\/doriterm\/discarded\//);
  expect(existsSync(join(dir, "b.md"))).toBe(false);
  expect(git(dir, "rev-parse", "refs/stash").trim()).toBe(theirs);
  git(dir, "restore", `--source=${dropped.saved ?? ""}`, "--", "b.md");
  expect(readFileSync(join(dir, "b.md"), "utf8")).toBe("new\n");
});

test("discard works while another worktree of the repository holds the stash", async () => {
  const dir = repo();
  writeFileSync(join(dir, ".git", "refs", "stash.lock"), "");
  const dropped = await gitCalls(localExec, {}).discard(dir, ["a.ts"]);
  expect(git(dir, "status", "--porcelain", "--", "a.ts")).toBe("");
  expect(git(dir, "diff", "--name-only", "HEAD", dropped.saved ?? "").trim()).toBe("a.ts");
});

test("discard keeps what was staged apart from what was in the file, and other staged files", async () => {
  const dir = repo();
  writeFileSync(join(dir, "a.ts"), "staged\n");
  git(dir, "add", "a.ts", "b.md");
  writeFileSync(join(dir, "a.ts"), "in the file\n");
  const { saved } = await gitCalls(localExec, {}).discard(dir, ["a.ts"]);
  expect(git(dir, "show", `${saved ?? ""}:a.ts`)).toBe("in the file\n");
  expect(git(dir, "show", `${saved ?? ""}^2:a.ts`)).toBe("staged\n");
  expect(staged(dir)).toBe("b.md");
});

test("a write works again once the core that was down is back", async () => {
  const dir = repo();
  let down = true;
  const rpc: Rpc = (method, params) =>
    down ? Promise.reject(new Error("the core is down")) : localExec(method, params);
  const box = gitCalls(rpc, {});
  await expect(box.stage(dir, ["a.ts"])).rejects.toThrow("the core is down");
  down = false;

  await box.stage(dir, ["a.ts"]);

  expect(staged(dir)).toBe("a.ts");
});

test("worktrees.add makes a worktree on a new branch that worktrees.list shows", async () => {
  const dir = repo();
  const box = gitCalls(localExec, {});
  const feature = join(temp("box-git-wt-"), "feature");
  await box.worktrees.add(dir, feature, { branch: "feature", create: true });
  const listed = await box.worktrees.list(dir);
  expect(listed.map((each) => [each.branch, each.folder])).toEqual([
    ["main", dir],
    ["feature", feature],
  ]);
});

test("paths outside the work tree and branches that read as flags are refused before git runs", async () => {
  const dir = repo();
  const box = gitCalls(localExec, {});
  for (const bad of ["/etc/passwd", "../x", "a/../../x", ""]) {
    await expect(box.stage(dir, [bad])).rejects.toMatchObject({ code: "usage" });
  }
  await expect(box.stage(dir, [])).rejects.toMatchObject({ code: "usage" });
  await expect(box.worktrees.add(dir, "../wt", { branch: "-x" })).rejects.toMatchObject({
    code: "usage",
  });
  await expect(box.worktrees.add(dir, "../wt", { branch: "a..b" })).rejects.toMatchObject({
    kind: "usage",
  });
});

test("commit, checkout and worktree removal need hc's grant check; without it they are refused", async () => {
  const box = gitCalls(localExec, {});
  const dir = repo();
  const refused = { code: "needs_hc", kind: "unsupported" };
  await expect(box.commit(dir, { message: "m" })).rejects.toMatchObject(refused);
  await expect(box.checkout(dir, "main")).rejects.toMatchObject(refused);
  await expect(box.worktrees.remove(dir, "../wt")).rejects.toMatchObject(refused);
});

test("a core with git methods gets each write with the folder, the machine and the calling terminal", async () => {
  const calls: { method: string; params: unknown }[] = [];
  const core: Rpc = async (method, params = {}) => {
    if (method === "rpc.discover")
      return {
        methods: [
          "git.stage",
          "git.commit",
          "git.checkout",
          "git.worktree.remove",
          "git.discard",
        ].map((name) => ({ name })),
      };
    calls.push({ method, params });
    return method === "git.commit" ? { sha: "abc" } : { saved: "refs/herdr/discarded/x" };
  };
  const box = gitCalls(core, { on: "box" }, "t7");
  await box.stage("/r", ["a.ts"]);
  expect(await box.commit("/r", { message: "fix", paths: ["a.ts"] })).toEqual({ sha: "abc" });
  await box.checkout("/r", "next", { create: true });
  await box.worktrees.remove("/r", "../wt");
  expect(await box.discard("/r", ["a.ts"])).toEqual({ saved: "refs/herdr/discarded/x" });
  const where = { folder: "/r", on: "box", caller: "t7" };
  expect(calls).toEqual([
    { method: "git.stage", params: { ...where, paths: ["a.ts"] } },
    { method: "git.commit", params: { ...where, message: "fix", paths: ["a.ts"] } },
    { method: "git.checkout", params: { ...where, branch: "next", create: true } },
    { method: "git.worktree.remove", params: { ...where, path: "../wt", force: false } },
    { method: "git.discard", params: { ...where, paths: ["a.ts"] } },
  ]);
});
