import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export interface SkillFile {
  /** The file's path inside the skill directory, `/`-separated (`references/hc.md`). */
  readonly path: string;
  readonly text: string;
}

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const SKILLS = join(ROOT, "skills");
const EXTENSIONS = join(ROOT, "extensions");

/**
 * What an agent never reads from a skill: its own tests, evals and development tools stay in the repository, and the
 * SDK's dev dependencies (`bun install` in scripts/) never reach a build made from that checkout.
 */
const DEV_ONLY = /^(?:evals\/|scripts\/(?:tests|tools|lint|node_modules)\/)/;

function walk(root: string, dir: string, into: SkillFile[]): void {
  for (const name of readdirSync(dir).toSorted()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(root, path, into);
    else into.push({ path: relative(root, path).split(sep).join("/"), text: readFileSync(path, "utf8") });
  }
}

/**
 * Every file an agent uses under `skills/<name>`, read when the host is built: imported `with { type: "macro" }`, so a
 * compiled host (the release binaries and the desktop app's) carries the files it was built with, and a checkout run
 * reads the checkout's. A source without SKILL.md fails the build.
 */
export function readSkillSource(name = "doriterm", source: string = join(SKILLS, name)): SkillFile[] {
  const files: SkillFile[] = [];
  try {
    walk(source, source, files);
  } catch (error) {
    // A build without the skill would ship a host that cannot install it: refuse to build instead.
    throw new Error(`the agent skill the host carries is missing: no skills/${name} at ${source}`, { cause: error });
  }
  if (!files.some((file) => file.path === "SKILL.md")) throw new Error(`skills/${name} at ${source} has no SKILL.md`);
  return files.filter((file) => !DEV_ONLY.test(file.path));
}

/**
 * Every file of `extensions/<name>`, the omo extension a host installs as `extensions/<name>/` under omo's agent
 * directory, where omo loads its `index.ts`. Read when the host is built, as a skill is.
 */
export function readExtensionSource(name: string, source: string = join(EXTENSIONS, name)): SkillFile[] {
  const files: SkillFile[] = [];
  try {
    walk(source, source, files);
  } catch (error) {
    throw new Error(`the omo extension the host carries is missing: no extensions/${name} at ${source}`, {
      cause: error,
    });
  }
  if (!files.some((file) => file.path === "index.ts"))
    throw new Error(`extensions/${name} at ${source} has no index.ts`);
  return files;
}
