import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { collectGitFacts, type GitFactsMemory } from "./git-facts.ts";
import { type GitPlaces } from "./git-read.ts";
import { type RunGit, runGit } from "./git-run.ts";
import { GitWatches, REREAD_MS, type WatchPath, watchTargets } from "./git-watch.ts";

/**
 * A git-facts tick starts git in a directory only when something in its repository changed since the last read, or a
 * minute passed (#3664): a host whose terminals sit idle in eight repositories must not start dozens of processes every
 * 5 s, which on Windows costs a process start and an antivirus scan each.
 */

const TICK_MS = 5_000;
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });

function repos(count: number): { root: string; dirs: string[] } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "git-watch-")));
  const dirs = Array.from({ length: count }, (_, index) => {
    const dir = join(root, `repo-${index}`);
    mkdirSync(dir);
    git(dir, "init", "-q", "-b", "main");
    writeFileSync(join(dir, "README"), "x\n");
    git(dir, "add", "README");
    git(dir, "commit", "-q", "-m", "first");
    return dir;
  });
  return { root, dirs };
}

/** A watch the test fires by hand: `fire(path)` is a change anywhere under a watched path. */
function handWatch(): { watch: WatchPath; fire(path: string): void; open: Set<string> } {
  const open = new Set<string>();
  const listeners = new Set<{ readonly path: string; readonly changed: () => void }>();
  return {
    open,
    watch: (target, changed) => {
      open.add(target.path);
      const listener = { path: target.path, changed };
      listeners.add(listener);
      return {
        alive: true,
        close: () => {
          listeners.delete(listener);
          if (![...listeners].some((each) => each.path === target.path)) open.delete(target.path);
        },
      };
    },
    fire: (path) => {
      for (const each of listeners) if (path.startsWith(each.path)) each.changed();
    },
  };
}

function counting(): { run: RunGit; reads: Map<string, number> } {
  const reads = new Map<string, number>();
  const run: RunGit = (dir, args, config) => {
    // Git runs at the top of the work tree, which git spells with slashes on Windows too.
    const at = resolve(dir);
    if (args[0] === "status") reads.set(at, (reads.get(at) ?? 0) + 1);
    return runGit(dir, args, config);
  };
  return { run, reads };
}

describe("collectGitFacts with watches (#3664)", () => {
  test("idle repositories are read once, confirmed once, then not again until something changes or a minute passes", async () => {
    const { root, dirs } = repos(8);
    try {
      const { run, reads } = counting();
      const hand = handWatch();
      const watches = new GitWatches(hand.watch);
      const memory: GitFactsMemory = new Map();
      const places: GitPlaces = new Map();
      let clock = 0;
      const tick = async (): Promise<Record<string, unknown>> => {
        const doc = await collectGitFacts(dirs, run, memory, places, watches, () => clock);
        clock += TICK_MS;
        return doc.dirs;
      };
      const first = await tick();
      expect(Object.keys(first)).toEqual(dirs);
      // 55 s of idle ticks: the first read and the one after the watch opened, nothing more.
      for (let at = 1; at < 12; at += 1) {
        // oxlint-disable-next-line no-await-in-loop -- ticks run one after another
        expect(await tick()).toEqual(first);
      }
      expect([...reads.values()]).toEqual(dirs.map(() => 2));

      const [changed] = dirs;
      if (changed === undefined) throw new Error("expected a repository");
      writeFileSync(join(changed, "new-file"), "y\n");
      hand.fire(join(changed, "new-file"));
      const after = await tick();
      expect(after[changed]).toMatchObject({ dirty: true });
      expect(reads.get(changed)).toBe(3);
      expect([...reads.values()].reduce((sum, count) => sum + count, 0)).toBe(8 * 2 + 1);

      // A minute after its last read, every directory is read again even with no event.
      clock += REREAD_MS;
      await tick();
      expect([...reads.values()].every((count) => count >= 3)).toBe(true);
      watches.close();
      expect(hand.open.size).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a directory that cannot be watched is read every tick, as before", async () => {
    const { root, dirs } = repos(1);
    try {
      const { run, reads } = counting();
      const watches = new GitWatches(() => undefined);
      for (let at = 0; at < 4; at += 1) {
        // oxlint-disable-next-line no-await-in-loop -- ticks run one after another
        await collectGitFacts(dirs, run, new Map(), new Map(), watches, () => at * TICK_MS);
      }
      expect([...reads.values()]).toEqual([4]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the folders of one work tree share one read a round, and a change shows for each of them (#5005)", async () => {
    const { root, dirs } = repos(2);
    try {
      const [shared = "", other = ""] = dirs;
      const folders = [shared, ...["a", "b", "c", "d", "e"].map((name) => join(shared, name))];
      for (const folder of folders.slice(1)) mkdirSync(folder);
      // A repository inside the first one is a work tree of its own.
      const nested = join(shared, "nested");
      mkdirSync(nested);
      git(nested, "init", "-q", "-b", "inner");
      const { run, reads } = counting();
      const hand = handWatch();
      const watches = new GitWatches(hand.watch);
      const memory: GitFactsMemory = new Map();
      const places: GitPlaces = new Map();
      const asked = [...folders, other, nested];
      const tick = () => collectGitFacts(asked, run, memory, places, watches, () => 0);

      const { dirs: first } = await tick();
      expect(Object.keys(first)).toEqual(asked);
      expect(new Set(folders.map((folder) => JSON.stringify(first[folder]))).size).toBe(1);
      expect(first[nested]).toMatchObject({ branch: "inner" });
      expect(Object.fromEntries(reads)).toEqual({ [shared]: 1, [other]: 1, [nested]: 1 });

      // The round after the watches opened reads each once more; then nothing is read until something changes.
      await tick();
      await tick();
      expect(Object.fromEntries(reads)).toEqual({ [shared]: 2, [other]: 2, [nested]: 2 });
      git(shared, "checkout", "-q", "-b", "feat");
      hand.fire(join(shared, "x"));
      const { dirs: after } = await tick();
      expect(folders.map((folder) => after[folder]?.branch)).toEqual(folders.map(() => "feat"));
      expect(reads.get(shared)).toBe(3);
      expect(reads.get(other)).toBe(2);
      watches.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a directory no terminal sits in any more stops being watched", async () => {
    const { root, dirs } = repos(2);
    try {
      const hand = handWatch();
      const watches = new GitWatches(hand.watch);
      await collectGitFacts(dirs, runGit, new Map(), new Map(), watches, () => 0);
      expect(hand.open.size).toBe(2);
      await collectGitFacts(dirs.slice(0, 1), runGit, new Map(), new Map(), watches, () => TICK_MS);
      expect([...hand.open]).toEqual(dirs.slice(0, 1));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("watchTargets", () => {
  test("a checkout's own .git is inside its work tree: one recursive watch", () => {
    expect(watchTargets("/w/a/src", { top: "/w/a", common: "/w/a/.git" })).toEqual([{ path: "/w/a", recursive: true }]);
  });
  test("a linked worktree's refs live in the main checkout's git directory: both are watched", () => {
    expect(watchTargets("/w/b", { top: "/w/b", common: "/w/a/.git" })).toEqual([
      { path: "/w/b", recursive: true },
      { path: "/w/a/.git", recursive: true },
    ]);
  });
  test("a directory in no repository is watched for a .git appearing in it, not recursively", () => {
    expect(watchTargets("/home/u", "no repository")).toEqual([{ path: "/home/u", recursive: false }]);
  });
});
