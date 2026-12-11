import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitMarksArgv, markAt, NOT_A_REPO, parseGitMarks } from "./git-marks.ts";

const sh = (argv: readonly string[], cwd?: string) => {
  const done = Bun.spawnSync([...argv], cwd === undefined ? {} : { cwd });
  return { code: done.exitCode, out: new Uint8Array(done.stdout) };
};

function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-marks-")));
  const git = (...args: string[]) => sh(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...args], dir);
  git("init", "-q");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "deploy.ts"), "a");
  writeFileSync(join(dir, "old.md"), "# notes kept across the rename\n");
  writeFileSync(join(dir, "gone.txt"), "deleted\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  writeFileSync(join(dir, "src", "deploy.ts"), "b");
  writeFileSync(join(dir, "new.txt"), "n");
  git("rm", "-q", "gone.txt");
  renameSync(join(dir, "old.md"), join(dir, "renamed.md"));
  git("add", "old.md", "renamed.md");
  return dir;
}

test("each changed path gets its mark, relative to the repository's top, renames once", () => {
  const dir = repo();
  const { code, out } = sh(gitMarksArgv(join(dir, "src")));
  expect(code).toBe(0);
  const marks = parseGitMarks(out);
  expect(marks.top).toBe(dir);
  expect(Object.fromEntries(marks.marks)).toEqual({
    "src/deploy.ts": "M",
    "new.txt": "?",
    "gone.txt": "D",
    "renamed.md": "R",
  });
});

test("a changed file has its mark; a clean file and a folder holding a change have none", () => {
  const marks = parseGitMarks(sh(gitMarksArgv(repo())).out);
  expect(markAt(marks, "src/deploy.ts")).toBe("M");
  expect(markAt(marks, "src")).toBeUndefined();
  expect(markAt(marks, "src/other.ts")).toBeUndefined();
});

test("a conflicted path reads U", () => {
  const top = new TextEncoder().encode("/r\0UU a.ts\0AA b.ts\0");
  expect(Object.fromEntries(parseGitMarks(top).marks)).toEqual({ "a.ts": "U", "b.ts": "U" });
});

test("a folder outside any repository exits NOT_A_REPO", () => {
  expect(sh(gitMarksArgv(mkdtempSync(join(tmpdir(), "no-repo-")))).code).toBe(NOT_A_REPO);
});

test("a copy git detects names its source once, as a rename does, so a clean file is never marked from the source", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-marks-copy-")));
  const git = (...args: string[]) => sh(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...args], dir);
  git("init", "-q");
  git("config", "diff.renames", "copies");
  writeFileSync(join(dir, "api.ts"), "clean\n");
  writeFileSync(join(dir, "v1_api.ts"), Array.from({ length: 50 }, (_, n) => `line ${n}\n`).join(""));
  git("add", "-A");
  git("commit", "-qm", "init");
  writeFileSync(join(dir, "v2_api.ts"), readFileSync(join(dir, "v1_api.ts")));
  writeFileSync(join(dir, "v1_api.ts"), "line 50\n", { flag: "a" });
  git("add", "-A");
  const marks = parseGitMarks(sh(gitMarksArgv(dir)).out);
  expect(Object.fromEntries(marks.marks)).toEqual({ "v1_api.ts": "M", "v2_api.ts": "M" });
  expect(markAt(marks, "api.ts")).toBeUndefined();
});
