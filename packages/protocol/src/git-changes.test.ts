import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitArgv, diffArgv, GIT_REFUSALS, parseChanges, statusArgv } from "./git-changes.ts";

const sh = (cwd: string, ...argv: string[]) => {
  const done = Bun.spawnSync(argv, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
  if (done.exitCode === null) throw new Error(`Child process terminated by ${done.signalCode}`);
  return {
    code: done.exitCode,
    out: new TextDecoder().decode(done.stdout),
    err: new TextDecoder().decode(done.stderr),
  };
};

/** The hunk lines of a unified diff from its first @@ on, the file header left out. */
const hunk = (patch: string): string[] => patch.slice(patch.indexOf("@@")).trimEnd().split("\n");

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

test("the diff is the file's unified patch against HEAD, hunk header included", () => {
  const dir = repo();
  writeFileSync(join(dir, "deploy.ts"), "a\nB\nc\n");
  expect(hunk(sh(dir, ...diffArgv(dir, "deploy.ts")).out)).toEqual(["@@ -1,3 +1,3 @@", " a", "-b", "+B", " c"]);
});

test("a new file diffs as all added lines", () => {
  const dir = repo();
  writeFileSync(join(dir, "notes.md"), "x\ny\n");
  expect(hunk(sh(dir, ...diffArgv(dir, "notes.md")).out)).toEqual(["@@ -0,0 +1,2 @@", "+x", "+y"]);
});

test("outside a repository, or for a path git does not know, the diff refuses instead of reading as no change", () => {
  const plain = mkdtempSync(join(tmpdir(), "git-changes-plain-"));
  expect(GIT_REFUSALS[sh(plain, ...diffArgv(plain, "x.ts")).code]).toBe("not a git repository");
  const dir = repo();
  expect(sh(dir, ...diffArgv(dir, "missing.ts")).code).toBe(4);
});

test("commit stages edits, deletions and new files, and a message shaped like a command stays text", () => {
  const dir = repo();
  writeFileSync(join(dir, "extra.ts"), "e\n");
  sh(dir, "git", "add", "-A");
  sh(dir, "git", "commit", "-q", "-m", "two");
  writeFileSync(join(dir, "deploy.ts"), "changed\n");
  rmSync(join(dir, "extra.ts"));
  writeFileSync(join(dir, "notes.md"), "x\n");
  const message = 'ship "it" $(touch pwned)';
  expect(sh(dir, ...commitArgv(dir, message)).code).toBe(0);
  expect(sh(dir, "git", "log", "-1", "--format=%s").out.trim()).toBe(message);
  expect(sh(dir, "git", "show", "--name-status", "--format=", "HEAD").out.trim().split("\n").toSorted()).toEqual([
    "A\tnotes.md",
    "D\textra.ts",
    "M\tdeploy.ts",
  ]);
  expect(existsSync(join(dir, "pwned"))).toBe(false);
  expect(parseChanges(sh(dir, ...statusArgv(dir)).out).files).toEqual([]);
});

test("a commit git refuses in a repository says git's reason, never that the folder is not a repository", () => {
  const dir = repo();
  sh(dir, "git", "config", "--unset", "user.email");
  sh(dir, "git", "config", "--unset", "user.name");
  writeFileSync(join(dir, "deploy.ts"), "changed\n");
  const done = Bun.spawnSync([...commitArgv(dir, "x")], {
    cwd: dir,
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", EMAIL: "", GIT_AUTHOR_EMAIL: "" },
  });
  if (done.exitCode === null) throw new Error(`Child process terminated by ${done.signalCode}`);
  expect(done.exitCode).not.toBe(0);
  expect(GIT_REFUSALS[done.exitCode]).toBeUndefined();
  expect(new TextDecoder().decode(done.stderr)).toContain("email");
});

test("the diff reads only paths of the repository: an absolute path or one leaving it is refused", () => {
  const dir = repo();
  expect(sh(dir, ...diffArgv(dir, "/etc/passwd")).code).toBe(4);
  expect(sh(dir, ...diffArgv(dir, "../outside")).code).toBe(4);
  expect(sh(dir, ...diffArgv(dir, "a/../../x")).code).toBe(4);
});

test("a folder given from ~/ is the machine's home", () => {
  const dir = realpathSync(repo());
  const home = realpathSync(join(dir, ".."));
  const name = dir.slice(home.length + 1);
  const done = Bun.spawnSync([...statusArgv(`~/${name}`)], {
    env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  expect(done.exitCode).toBe(0);
});

test("before the first commit a staged file has its line counts and its diff", () => {
  const dir = mkdtempSync(join(tmpdir(), "git-changes-unborn-"));
  sh(dir, "git", "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.ts"), "1\n2\n");
  sh(dir, "git", "add", "a.ts");
  expect(parseChanges(sh(dir, ...statusArgv(dir)).out).files).toEqual([
    { path: "a.ts", status: "A", added: 2, removed: 0 },
  ]);
  const diff = sh(dir, ...diffArgv(dir, "a.ts"));
  expect(diff.code).toBe(0);
  expect(hunk(diff.out)).toEqual(["@@ -0,0 +1,2 @@", "+1", "+2"]);
});

test("a renamed and edited file, and a path holding a tab, keep their counts", () => {
  const dir = repo();
  writeFileSync(join(dir, "tab\tname.ts"), "t\n");
  sh(dir, "git", "add", "-A");
  sh(dir, "git", "commit", "-q", "-m", "tab");
  renameSync(join(dir, "deploy.ts"), join(dir, "ship.ts"));
  writeFileSync(join(dir, "ship.ts"), "a\nb\nc\nd\n");
  writeFileSync(join(dir, "tab\tname.ts"), "t\nu\n");
  sh(dir, "git", "add", "-A");
  const files = parseChanges(sh(dir, ...statusArgv(dir)).out).files;
  expect(files.find((file) => file.path === "ship.ts")).toMatchObject({ status: "R", added: 1, removed: 0 });
  expect(files.find((file) => file.path === "tab\tname.ts")).toMatchObject({ added: 1, removed: 0 });
});

test("from a folder inside the repository, a new file keeps its line count and every listed path diffs", () => {
  const dir = repo();
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "app", "main.ts"), "1\n");
  sh(dir, "git", "add", "-A");
  sh(dir, "git", "commit", "-q", "-m", "app");
  writeFileSync(join(dir, "app", "main.ts"), "1\n2\n");
  writeFileSync(join(dir, "app", "notes.md"), "x\ny\n");
  const sub = join(dir, "app");
  const changes = parseChanges(sh(sub, ...statusArgv(sub)).out);
  expect(changes.root).toBe(realpathSync(dir));
  expect(changes.files).toEqual([
    { path: "app/main.ts", status: "M", added: 1, removed: 0 },
    { path: "app/notes.md", status: "?", added: 2, removed: 0 },
  ]);
  expect(hunk(sh(sub, ...diffArgv(sub, "app/main.ts")).out)).toEqual(["@@ -1 +1,2 @@", " 1", "+2"]);
  expect(hunk(sh(sub, ...diffArgv(sub, "app/notes.md")).out)).toEqual(["@@ -0,0 +1,2 @@", "+x", "+y"]);
});
