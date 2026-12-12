import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseWorktrees,
  parseWorktreeStates,
  worktreeAddArgv,
  worktreeRemoveArgv,
  worktreesArgv,
  worktreeSlug,
  worktreeStatesArgv,
} from "./git-worktrees.ts";

const scratch = (prefix: string) => realpathSync(mkdtempSync(join(tmpdir(), prefix)));

const sh = (cwd: string, argv: readonly string[], home: string) => {
  const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null" };
  const done = Bun.spawnSync([...argv], { cwd, env });
  return { code: done.exitCode, out: new TextDecoder().decode(done.stdout) };
};

const git = (dir: string, ...args: string[]) =>
  sh(dir, ["git", "-c", "user.name=t", "-c", "user.email=t@e", ...args], dir);

function repo(name = "site"): { readonly dir: string; readonly home: string } {
  const home = scratch("git-wt-home-");
  const dir = join(scratch("git-wt-"), name);
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a"), "a\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "i");
  return { dir, home };
}

test("a new branch gets a worktree in herdr-app's folder, listed after the main checkout with the machine's home", () => {
  const { dir, home } = repo();
  const added = sh(dir, worktreeAddArgv(dir, "feature/x"), home);
  expect(added).toEqual({ code: 0, out: `${home}/.herdr/worktrees/site/feature-x` });
  expect(parseWorktrees(sh(dir, worktreesArgv(dir), home).out)).toEqual({
    home,
    trees: [
      { folder: dir, branch: "main", main: true, locked: false, prunable: false },
      { folder: added.out, branch: "feature/x", main: false, locked: false, prunable: false },
    ],
  });
});

test("a branch that exists is checked out instead of made, and a name git refuses says why", () => {
  const { dir, home } = repo();
  git(dir, "branch", "old");
  expect(sh(dir, worktreeAddArgv(dir, "old"), home).code).toBe(0);
  expect(git(join(home, ".herdr/worktrees/site/old"), "rev-parse", "HEAD").out).toBe(git(dir, "rev-parse", "old").out);
  const refused = Bun.spawnSync([...worktreeAddArgv(dir, "bad..name")], {
    cwd: dir,
    env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  expect(refused.exitCode).toBe(1);
  expect(new TextDecoder().decode(refused.stderr)).toContain("not a valid branch name");
});

test("each worktree's state: changed files, ahead and behind its upstream, and a missing folder as gone", () => {
  const { dir, home } = repo();
  const tracked = sh(dir, worktreeAddArgv(dir, "tracked"), home).out;
  const plain = sh(dir, worktreeAddArgv(dir, "plain"), home).out;
  git(tracked, "branch", "-q", "--set-upstream-to=main");
  git(tracked, "commit", "-q", "--allow-empty", "-m", "ahead");
  git(dir, "commit", "-q", "--allow-empty", "-m", "m1");
  git(dir, "commit", "-q", "--allow-empty", "-m", "m2");
  writeFileSync(join(plain, "b"), "b\n");
  writeFileSync(join(plain, "a"), "changed\n");
  const folders = [dir, tracked, plain, join(home, "gone")];
  expect(parseWorktreeStates(sh(dir, worktreeStatesArgv(folders), home).out)).toEqual([
    { changed: 0, ahead: null, behind: null },
    { changed: 0, ahead: 1, behind: 2 },
    { changed: 2, ahead: null, behind: null },
    null,
  ]);
});

test("remove takes a clean worktree and refuses one with changes; a folder outside git exits 5", () => {
  const { dir, home } = repo();
  const clean = sh(dir, worktreeAddArgv(dir, "clean"), home).out;
  const dirty = sh(dir, worktreeAddArgv(dir, "dirty"), home).out;
  writeFileSync(join(dirty, "x"), "x\n");
  expect(sh(dir, worktreeRemoveArgv(dir, clean), home).code).toBe(0);
  expect(sh(dir, worktreeRemoveArgv(dir, dirty), home).code).not.toBe(0);
  expect(parseWorktrees(sh(dir, worktreesArgv(dir), home).out).trees.map((tree) => tree.branch)).toEqual([
    "main",
    "dirty",
  ]);
  expect(sh(home, worktreesArgv(scratch("not-git-")), home).code).toBe(5);
});

test("a ~/ folder is read in the machine's home, and a worktree folder holding a newline keeps its whole path", () => {
  const { dir, home } = repo("two\nlines");
  const inside = join(home, "repo");
  git(home, "clone", "-q", dir, inside);
  expect(parseWorktrees(sh(home, worktreesArgv("~/repo"), home).out).trees[0]?.folder).toBe(inside);
  const added = sh(dir, worktreeAddArgv(dir, "nl"), home).out;
  expect(added).toContain("two\nlines");
  expect(parseWorktrees(sh(dir, worktreesArgv(dir), home).out).trees[1]?.folder).toBe(added);
});

test("a branch name made of symbols only still gets its own folder", () => {
  expect(worktreeSlug("fix/ünïcode bug")).toBe("fix-ünïcode-bug");
  expect(worktreeSlug("///")).toMatch(/^branch-[0-9a-f]{8}$/);
  expect(worktreeSlug("///")).not.toBe(worktreeSlug("+++"));
});
