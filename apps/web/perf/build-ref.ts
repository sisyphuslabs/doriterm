import { existsSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..");

async function run(argv: readonly string[], cwd: string): Promise<void> {
  const code = await Bun.spawn([...argv], { cwd, stdio: ["ignore", "inherit", "inherit"] }).exited;
  if (code !== 0) throw new Error(`${argv.join(" ")} failed in ${cwd} (exit ${code})`);
}

/**
 * Builds the web app at a git ref into `<out>/dist-<label>` and returns that directory: the ref is checked out in its own
 * worktree under `out` (dependencies installed from its own lockfile), so base and candidate are built on the same box
 * from the same toolchain. A build already there is reused.
 */
export async function buildRef(label: string, ref: string, out: string): Promise<string> {
  const dist = join(out, `dist-${label}`);
  if (existsSync(join(dist, "index.html"))) return dist;
  const tree = join(out, `tree-${label}`);
  if (!existsSync(tree)) await run(["git", "worktree", "add", "--detach", tree, ref], REPO);
  await run(["bun", "install", "--frozen-lockfile"], tree);
  await run(["bunx", "--bun", "vite", "build", "--outDir", dist, "--emptyOutDir"], join(tree, "apps", "web"));
  return dist;
}
