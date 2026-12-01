import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorktrees, worktreeAddArgv, worktreeRemoveArgv, worktreesArgv } from "./git-worktrees.ts";

const sh = (cwd: string, argv: readonly string[]) => {
  const done = Bun.spawnSync([...argv], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
  return { code: done.exitCode, out: new TextDecoder().decode(done.stdout) };
};

function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-wt-")));
  sh(dir, ["git", "init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "a"), "a\n");
  sh(dir, ["git", "-c", "user.name=t", "-c", "user.email=t@e", "commit", "-q", "--allow-empty", "-m", "i"]);
  return dir;
}

test("the list names each worktree's folder and branch, the main one first", () => {
  const dir = repo();
  const extra = join(realpathSync(tmpdir()), `wt-${crypto.randomUUID()}`);
  expect(sh(dir, worktreeAddArgv(dir, extra, "feature-x")).code).toBe(0);
  expect(parseWorktrees(sh(dir, worktreesArgv(dir)).out)).toEqual([
    { folder: dir, branch: "main", main: true },
    { folder: extra, branch: "feature-x", main: false },
  ]);
  expect(sh(dir, worktreeRemoveArgv(dir, extra)).code).toBe(0);
  expect(parseWorktrees(sh(dir, worktreesArgv(dir)).out)).toHaveLength(1);
});

test("a worktree folder holding a newline keeps its whole path", () => {
  const dir = repo();
  const extra = join(realpathSync(tmpdir()), `wt-${crypto.randomUUID()}\nsecond`);
  expect(sh(dir, worktreeAddArgv(dir, extra, "nl")).code).toBe(0);
  expect(parseWorktrees(sh(dir, worktreesArgv(dir)).out)[1]?.folder).toBe(extra);
  sh(dir, worktreeRemoveArgv(dir, extra));
});
