import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..");
/** The file in a build that names the commit it was built from. */
const STAMP = ".perf-ref";

async function run(argv: readonly string[], cwd: string): Promise<string> {
  const child = Bun.spawn([...argv], { cwd, stdio: ["ignore", "pipe", "inherit"] });
  const [code, text] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  if (code !== 0) throw new Error(`${argv.join(" ")} failed in ${cwd} (exit ${code})`);
  return text.trim();
}

/** The commit a ref names now, so `HEAD` or a branch is pinned to one SHA for the whole run. */
export const resolveRef = (ref: string): Promise<string> =>
  run(["git", "rev-parse", "--verify", `${ref}^{commit}`], REPO);

/**
 * Builds the web app at a git ref into `<out>/dist-<label>` and returns that directory. The ref is resolved to its commit
 * first and the build is stamped with it (`.perf-ref`): a build is reused only when its stamp names that same commit,
 * so a second run after a new commit never measures the old one. The commit is checked out in a worktree of its own
 * (dependencies from its own lockfile), built with this box's toolchain, and the worktree is removed afterwards.
 */
export async function buildRef(label: string, ref: string, out: string): Promise<string> {
  const sha = await resolveRef(ref);
  const dist = join(out, `dist-${label}`);
  const stamp = join(dist, STAMP);
  if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === sha) return dist;
  const tree = join(out, `tree-${label}`);
  await run(["git", "worktree", "remove", "--force", tree], REPO).catch(() =>
    rmSync(tree, { recursive: true, force: true }),
  );
  await run(["git", "worktree", "prune"], REPO);
  await run(["git", "worktree", "add", "--detach", tree, sha], REPO);
  try {
    await run(["bun", "install", "--frozen-lockfile"], tree);
    await run(["bunx", "--bun", "vite", "build", "--outDir", dist, "--emptyOutDir"], join(tree, "apps", "web"));
    writeFileSync(stamp, `${sha}\n`);
  } finally {
    await run(["git", "worktree", "remove", "--force", tree], REPO);
  }
  return dist;
}
