import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "./clock.ts";
import type { OwnedPaths } from "./owned-paths.ts";

export const IDLE_CHECK_MS = 30_000;
export const TREE_KEEP_MS = 7 * 86_400_000;

// A tree name becomes a folder name: only a plain segment is ever joined to a path.
const TREE_NAME = /^[A-Za-z0-9_-]+$/;

const treesOf = (owned: OwnedPaths): string => join(owned.endpoint, "tree");

export const currentTree = (owned: OwnedPaths): string | undefined => {
  const file = join(owned.endpoint, "current");
  if (!existsSync(file)) return undefined;
  const name = readFileSync(file, "utf8").trim();
  return TREE_NAME.test(name) ? name : undefined;
};

export const pruneTrees = (owned: OwnedPaths, own: string, clock: Clock): readonly string[] => {
  const dir = treesOf(owned);
  if (!existsSync(dir)) return [];
  const keep = new Set([own, currentTree(owned)]);
  const gone = readdirSync(dir, { withFileTypes: true }).filter(
    (entry) =>
      entry.isDirectory() &&
      TREE_NAME.test(entry.name) &&
      !keep.has(entry.name) &&
      clock.now() - statSync(join(dir, entry.name)).mtimeMs > TREE_KEEP_MS,
  );
  for (const entry of gone) owned.removeTree(join(dir, entry.name));
  return gone.map((entry) => entry.name);
};

export type TreeWatchDeps = {
  readonly owned: OwnedPaths;
  readonly own: string;
  readonly clock: Clock;
  /** True while an op runs, a request is being answered, or a restart is pending. */
  readonly busy: () => boolean;
  readonly leave: () => void;
};

// A newer SDK installs its tree and rewrites `current`; the worker moves over only when idle, so
// no run is ever cut by an update.
export const treeWatch = (deps: TreeWatchDeps) => {
  let cancel = (): void => {};
  let done = false;
  const check = (): void => {
    if (done || deps.busy()) return;
    const next = currentTree(deps.owned);
    if (next === undefined || next === deps.own) return;
    if (!existsSync(join(treesOf(deps.owned), next))) return;
    done = true;
    cancel();
    deps.leave();
  };
  const tick = (): void => {
    cancel = deps.clock.after(IDLE_CHECK_MS, () => {
      check();
      if (!done) tick();
    });
  };
  tick();
  return {
    check,
    stop: (): void => {
      done = true;
      cancel();
    },
  };
};
