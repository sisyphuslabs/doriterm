import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Rpc } from "../../src/rpc.ts";

const made: string[] = [];
export const temp = (prefix: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
};
/** Removes every folder `temp` made; each test file runs it after each of its tests. */
export const cleanTemp = (): void => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
};

const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@e",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@e",
};

/** A core on this machine with no git.* methods: machine.exec runs the argv here. */
export const localExec: Rpc = async (method, params) => {
  if (method === "rpc.discover") return { methods: [] };
  const given = params?.["argv"];
  const argv = Array.isArray(given) ? given.map(String) : [];
  const done = Bun.spawnSync(argv, { env: ENV });
  return {
    code: done.exitCode,
    stdout: Buffer.from(done.stdout).toString("base64"),
    stderr: Buffer.from(done.stderr).toString("base64"),
  };
};

export const git = (dir: string, ...args: string[]): string =>
  Bun.spawnSync(["git", ...args], { cwd: dir, env: ENV }).stdout.toString();

/** A repository with one commit, a.ts changed since, and b.md new. */
export const repo = (): string => {
  const dir = temp("box-git-");
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.ts"), "x\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "i");
  writeFileSync(join(dir, "a.ts"), "y\n");
  writeFileSync(join(dir, "b.md"), "new\n");
  return dir;
};
