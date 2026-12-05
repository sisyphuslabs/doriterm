import { parseSkillUpdate, type SkillKept, type SkillUpdate } from "@doriface/protocol";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DirResult, InstallAction } from "./agent-skill.ts";

/** Where a host keeps its last skill update, so a restart with nothing new reports nothing new. */
export interface UpdateStore {
  read(): Promise<SkillUpdate | undefined>;
  write(update: SkillUpdate): Promise<void>;
}

export const UPDATE_FILE = "skill-update.json";

/** The last update in `<stateDir>/skill-update.json`; a missing or unreadable file is no update yet. */
export function fileUpdateStore(stateDir: string): UpdateStore {
  const path = join(stateDir, UPDATE_FILE);
  return {
    read: async () => {
      try {
        return parseSkillUpdate(JSON.parse(await readFile(path, "utf8")));
      } catch {
        return undefined;
      }
    },
    write: (update) => writeFile(path, `${JSON.stringify(update, null, 2)}\n`, { mode: 0o600 }),
  };
}

/** For a host that keeps no state: the last update lives as long as the process. */
export function memoryUpdateStore(): UpdateStore {
  let last: SkillUpdate | undefined;
  return {
    read: () => Promise.resolve(last),
    write: (update) => {
      last = update;
      return Promise.resolve();
    },
  };
}

export interface SkillRefresh {
  readonly skill: string;
  readonly results: readonly DirResult<InstallAction>[];
}

/**
 * The update to report after a refresh, or undefined when there is nothing new: a copy updated, or, the first time
 * this version runs, a copy left alone (the person edited it, or no host wrote it), which a later restart repeats only
 * by keeping the same report.
 */
export function updateOf(
  refreshes: readonly SkillRefresh[],
  version: string,
  previous: SkillUpdate | undefined,
  now: Date,
): SkillUpdate | undefined {
  const pick = (action: InstallAction) =>
    refreshes.flatMap(({ skill, results }) =>
      results.filter((result) => result.action === action).map((result) => ({ skill, dir: result.dir })),
    );
  const updated = pick("updated");
  const reasoned = (action: InstallAction, kept: SkillKept) =>
    pick(action).map(({ skill, dir }) => ({ skill, dir, kept }));
  const kept = reasoned("edited", "edited").concat(reasoned("foreign", "unmanaged"));
  const newVersion = previous?.version !== version;
  if (updated.length === 0 && !(newVersion && kept.length > 0)) return undefined;
  return { id: `${version}@${now.toISOString()}`, at: now.toISOString(), version, updated, kept };
}
