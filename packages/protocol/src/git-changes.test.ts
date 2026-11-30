import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitArgv, diffArgv, parseChanges, parseDiff, statusArgv } from "./git-changes.ts";

const sh = (cwd: string, ...argv: string[]) => {
  const done = Bun.spawnSync(argv, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
  return {
    code: done.exitCode,
    out: new TextDecoder().decode(done.stdout),
    err: new TextDecoder().decode(done.stderr),
  };
};

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "git-changes-"));
  sh(dir, "git", "init", "-q", "-b", "main");
  sh(dir, "git", "config", "user.email", "t@example.com");
  sh(dir, "git", "config", "user.name", "t");
  writeFileSync(join(dir, "deploy.ts"), "a\nb\nc\n");
  sh(dir, "git", "add", "-A");
  sh(dir, "git", "commit", "-q", "-m", "init");
  return dir;
}

test("status names the branch and every changed file with its added and removed lines; a new file reads as new", () => {
  const dir = repo();
  writeFileSync(join(dir, "deploy.ts"), "a\nB\nc\nd\n");
  writeFileSync(join(dir, "notes.md"), "hi\n");
  const changes = parseChanges(sh(dir, ...statusArgv(dir)).out);
  expect(changes.branch).toBe("main");
  expect(changes.root).toBe(realpathSync(dir));
  expect(changes.files).toEqual([
    { path: "deploy.ts", status: "M", added: 2, removed: 1 },
    { path: "notes.md", status: "?", added: 1, removed: 0 },
  ]);
});

test("a clean tree has no files", () => {
  const dir = repo();
  expect(parseChanges(sh(dir, ...statusArgv(dir)).out).files).toEqual([]);
});

test("the diff carries old and new line numbers for each line", () => {
  const dir = repo();
  writeFileSync(join(dir, "deploy.ts"), "a\nB\nc\n");
  const lines = parseDiff(sh(dir, ...diffArgv(dir, "deploy.ts")).out);
  expect(lines).toEqual([
    { kind: "context", old: 1, new: 1, text: "a" },
    { kind: "removed", old: 2, new: null, text: "b" },
    { kind: "added", old: null, new: 2, text: "B" },
    { kind: "context", old: 3, new: 3, text: "c" },
  ]);
});

test("a new file diffs as all added lines", () => {
  const dir = repo();
  writeFileSync(join(dir, "notes.md"), "x\ny\n");
  expect(parseDiff(sh(dir, ...diffArgv(dir, "notes.md")).out).map((line) => line.kind)).toEqual(["added", "added"]);
});

test("outside a repository, or for a path git does not know, the diff refuses instead of reading as no change", () => {
  const plain = mkdtempSync(join(tmpdir(), "git-changes-plain-"));
  expect(sh(plain, ...diffArgv(plain, "x.ts")).code).toBe(128);
  const dir = repo();
  expect(sh(dir, ...diffArgv(dir, "missing.ts")).code).toBe(4);
});

test("commit stages every change and commits it with the message as an argument, never a shell line", () => {
  const dir = repo();
  writeFileSync(join(dir, "notes.md"), "x\n");
  const message = 'ship "it" $(touch pwned)';
  expect(sh(dir, ...commitArgv(dir, message)).code).toBe(0);
  expect(sh(dir, "git", "log", "-1", "--format=%s").out.trim()).toBe(message);
  expect(parseChanges(sh(dir, ...statusArgv(dir)).out).files).toEqual([]);
});
