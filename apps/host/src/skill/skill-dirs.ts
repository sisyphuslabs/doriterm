import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SkillTarget } from "./agent-skill.ts";
import { skillTargets } from "./skill-targets.ts";

/** The skill directories `skill install --dir` wrote into, kept in the state dir so the running host updates them too. */
export const DIRS_FILE = "skill-dirs.json";

export function readSkillDirs(stateDir: string): string[] {
  try {
    const value: unknown = JSON.parse(readFileSync(join(stateDir, DIRS_FILE), "utf8"));
    return Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];
  } catch {
    // No file yet, or one that cannot be read: no directory was named, and the defaults still apply.
    return [];
  }
}

const writeDirs = (stateDir: string, dirs: readonly string[]): void => {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(stateDir, DIRS_FILE), `${JSON.stringify(dirs, null, 2)}\n`, { mode: 0o600 });
};

export const recordSkillDirs = (stateDir: string, targets: readonly SkillTarget[]): void =>
  writeDirs(stateDir, [...new Set([...readSkillDirs(stateDir), ...targets.map((target) => target.path)])]);

/** Drops the directories an uninstall emptied, so the host stops looking there. */
export function forgetSkillDirs(stateDir: string, targets: readonly SkillTarget[]): void {
  const gone = new Set(targets.map((target) => target.path));
  const kept = readSkillDirs(stateDir).filter((dir) => !gone.has(dir));
  if (kept.length !== readSkillDirs(stateDir).length) writeDirs(stateDir, kept);
}

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** Where a running host manages the skills: the defaults and every directory an install named, each once. */
export function managedTargets(home: string, stateDir: string): readonly SkillTarget[] {
  const recorded = readSkillDirs(stateDir);
  const all = [...skillTargets(home), ...(recorded.length === 0 ? [] : skillTargets(home, recorded))];
  const seen = new Set<string>();
  return all.filter((target) => {
    const key = real(target.path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
