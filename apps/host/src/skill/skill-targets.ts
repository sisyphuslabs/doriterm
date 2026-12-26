import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { SkillBundle, SkillTarget } from "./agent-skill.ts";

const shownFrom = (home: string, path: string): string =>
  path === home ? "~" : path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length).split(sep).join("/")}` : path;

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/**
 * Where an omo extension goes: `extensions/` under omo's agent directory (`OMO_CODING_AGENT_DIR`, else `~/.omo/agent`),
 * which omo loads each `<name>/index.ts` from. Nowhere when omo is not set up here: a host does not make its directory.
 */
export function omoExtensionTargets(
  home: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  present: (path: string) => boolean = existsSync,
): readonly SkillTarget[] {
  const agentDir = env["OMO_CODING_AGENT_DIR"] || join(home, ".omo", "agent");
  const path = join(isAbsolute(agentDir) ? agentDir : resolve(agentDir), "extensions");
  return present(dirname(path)) ? [{ path, shown: shownFrom(home, path) }] : [];
}

/** The directories `bundle` is installed into: an omo extension's, or the agent skill directories `skills` names. */
export const bundleTargets = (
  bundle: SkillBundle,
  home: string,
  skills: () => readonly SkillTarget[],
): readonly SkillTarget[] => (bundle.kind === "omo-extension" ? omoExtensionTargets(home) : skills());

/**
 * The agent skill directories the skill goes into: the `dirs` given (`--dir`), else `~/.agents/skills` (which Codex,
 * OpenCode and other agents read; made when absent) and `~/.claude/skills` when Claude Code is set up (`~/.claude`).
 */
export function skillTargets(
  home: string,
  dirs: readonly string[] = [],
  present: (path: string) => boolean = existsSync,
): readonly SkillTarget[] {
  const paths =
    dirs.length > 0
      ? dirs.map((dir) => (isAbsolute(dir) ? dir : resolve(dir)))
      : [join(home, ".agents", "skills"), ...(present(join(home, ".claude")) ? [join(home, ".claude", "skills")] : [])];
  // One directory reached by two names (~/.claude/skills linked to ~/.agents/skills) is written once.
  const seen = new Set<string>();
  return paths.flatMap((path) => {
    const key = real(path);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ path, shown: shownFrom(home, path) }];
  });
}
