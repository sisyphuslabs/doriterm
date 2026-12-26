import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { buildRef, resolveRef } from "../build-ref.ts";
import { command } from "./command.ts";

export const REPO = join(import.meta.dir, "..", "..", "..", "..");
const HOST_BENCH = join("apps", "host", "scripts", "bench.ts");

/** One commit, built every way the steps run it. */
export interface Build {
  readonly sha: string;
  /** The web app's build. */
  readonly dist: string;
  /** The packaged desktop app's executable. */
  readonly app: string;
  /** A checkout with its dependencies, for the host bench. */
  readonly tree: string;
}

/**
 * Builds both commits under `out` with this machine's toolchain, and reuses what an earlier run with the same `out`
 * finished for the same commits. `removeTrees` ends the two checkouts.
 */
export async function buildBoth(before: string, after: string, out: string): Promise<{ before: Build; after: Build }> {
  const [a, b] = await Promise.all([resolveRef(before), resolveRef(after)]);
  const webBefore = await buildRef("before", a, out);
  const webAfter = await buildRef("after", b, out);
  const desktop = join(out, "desktop");
  const named = join(desktop, `built-${a}-${b}`);
  if (!existsSync(named)) {
    await removeTrees(out);
    mkdirSync(desktop, { recursive: true });
    const env = { RUNNER_TEMP: desktop, GITHUB_ENV: named, OS: "linux", ARCH: process.arch, REF_A: a, REF_B: b };
    try {
      await command(["bash", "apps/desktop/scripts/perf/build-apps.sh"], REPO, env, join(desktop, "build.log"));
    } catch (error) {
      await removeTrees(out);
      throw error;
    }
  }
  const app = (letter: string): string => {
    const path = new RegExp(`^APP_${letter}=(.+)$`, "m").exec(readFileSync(named, "utf8"))?.[1];
    if (path === undefined) throw new Error(`${named} names no app ${letter}`);
    return path;
  };
  const trees = { before: join(desktop, "src-a"), after: join(desktop, "src-b") };
  // Both hosts are timed by this checkout's bench: an older one may time something else.
  await Promise.all(Object.values(trees).map((tree) => copyFile(join(REPO, HOST_BENCH), join(tree, HOST_BENCH))));
  writeFileSync(join(out, "commits.json"), `${JSON.stringify({ before: a, after: b })}\n`);
  return {
    before: { sha: a, dist: webBefore, app: app("A"), tree: trees.before },
    after: { sha: b, dist: webAfter, app: app("B"), tree: trees.after },
  };
}

/** Removes the desktop checkouts; the built apps stay. */
export async function removeTrees(out: string): Promise<void> {
  for (const tree of ["src-a", "src-b"].map((name) => join(out, "desktop", name))) {
    if (existsSync(tree))
      // oxlint-disable-next-line no-await-in-loop -- git takes one lock for every worktree
      await command(["git", "worktree", "remove", "--force", tree], REPO, {}, join(out, "desktop", "remove.log"));
  }
}
