import { type SkillDirStatus, type SkillState, type SkillStatus, skillsOf } from "@doriface/protocol";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { requestControl } from "../control.ts";
import { installSkill, NoBundledSkill, type SkillBundle, uninstallSkill } from "../skill/agent-skill.ts";
// The one module that imports the bundle: Bun 1.4.4 leaves a macro call unreplaced in a module two others import.
import { BUNDLED_FOR_AGENTS, BUNDLED_SKILL, BUNDLED_SKILLS } from "../skill/bundled.ts";
import type { OmoSessionProbe } from "../skill/omo-sessions.ts";
import { type AgentSkill, agentSkill } from "../skill/skill-host.ts";
import { bundleTargets, skillTargets } from "../skill/skill-targets.ts";
import { forgetSkillDirs, managedTargets, recordSkillDirs } from "../skill/skill-dirs.ts";
import { fileUpdateStore, memoryUpdateStore } from "../skill/skill-update.ts";
import { defaultStateDir } from "../state/files.ts";

export const SKILL_USAGE = `usage: doriface-host skill install [--dir <skills dir>]...
       doriface-host skill status [--json] [--dir <skills dir>]...
       doriface-host skill uninstall [--dir <skills dir>]...

  Installs the agent skill this host carries (doriterm) into the agent skill directories found here: ~/.agents/skills
  (made when absent) and ~/.claude/skills when Claude Code is set up, or each --dir given. It also installs the omo
  extension that draws omo's conversation in a Doriterm pane (doriterm-dsp) under ~/.omo/agent/extensions when omo is
  set up. A directory the host did not write, or one it wrote that was changed since, is reported and never
  overwritten or removed.

  --dir <dir>          an agent skill directory to use instead of the ones found (repeatable)
  --json               status: print the status as JSON
  --state-dir <dir>    the running host to tell, so the app shows the change (default $DORIFACE_HOST_STATE_DIR)`;

export { BUNDLED_SKILL, BUNDLED_SKILLS };

/**
 * What a running host manages for the agents: the bundled skills, in the directories found under this user's home and
 * every directory `skill install --dir` named, and the omo extension, in omo's; the last update it made is kept in its
 * state dir, so a restart with nothing new reports nothing new.
 */
export const hostAgentSkill = (
  stateDir?: string,
  home: string = homedir(),
  bundles: readonly SkillBundle[] = BUNDLED_FOR_AGENTS,
  probe: Partial<OmoSessionProbe> = {},
): AgentSkill =>
  agentSkill(
    bundles,
    (bundle) =>
      bundleTargets(bundle, home, () => (stateDir === undefined ? skillTargets(home) : managedTargets(home, stateDir))),
    () => new Date(),
    stateDir === undefined ? memoryUpdateStore() : fileUpdateStore(stateDir),
    probe,
  );

export interface SkillCommandEnv {
  readonly bundles?: readonly SkillBundle[];
  readonly home?: string;
  readonly now?: () => Date;
  /** Tells a running host the skill changed; resolves undefined when none runs. */
  readonly notify?: (stateDir: string) => Promise<unknown>;
}

const STATE_WORDS: Readonly<Record<SkillState, string>> = {
  installed: "installed",
  outdated: "outdated (written by an older host)",
  missing: "not installed",
  foreign: "not managed by Doriterm (a skill this host did not write; left alone)",
};

const dirWord = ({ state, version, kept }: SkillDirStatus): string =>
  kept === "edited"
    ? `changed by hand since v${version ?? "?"} was installed; left alone, not updated`
    : `${STATE_WORDS[state]}${version === undefined || state === "foreign" ? "" : ` (v${version})`}`;

function statusLines(status: SkillStatus): string {
  const lines = skillsOf(status).flatMap(({ name, bundled, dirs }) =>
    [bundled === null ? `${name}: this host build does not carry it` : `${name}: bundled v${bundled}`].concat(
      dirs.map((dir) => `  ${dir.dir}/${name}: ${dirWord(dir)}`),
    ),
  );
  return `${lines.join("\n")}\n`;
}

interface Line {
  readonly dir: string;
  readonly text: string;
  readonly failed: boolean;
}

/** One line per skill directory; answers the exit code: 1 when any directory failed. */
function report(lines: readonly Line[], out: (text: string) => void): number {
  for (const { dir, text } of lines) out(`${dir}: ${text}\n`);
  return lines.some((line) => line.failed) ? 1 : 0;
}

const failedLine = (dir: string, error: string | undefined): Line => ({
  dir,
  text: `failed: ${error ?? "unknown error"}`,
  failed: true,
});

const notifyHost = (stateDir: string): Promise<unknown> =>
  requestControl(stateDir, { op: "skill-changed" }).catch(() => undefined);

/** `doriface-host skill install|status|uninstall`; answers the exit code. */
export async function skillCommand(
  args: readonly string[],
  out: (text: string) => void,
  env: SkillCommandEnv,
): Promise<number> {
  const [action, ...rest] = args;
  const { values } = parseArgs({
    args: rest,
    strict: true,
    allowPositionals: false,
    options: {
      dir: { type: "string", multiple: true, default: [] },
      json: { type: "boolean", default: false },
      "state-dir": { type: "string" },
    },
  });
  const bundles = env.bundles ?? BUNDLED_FOR_AGENTS;
  const home = env.home ?? homedir();
  const targets = skillTargets(home, values.dir);
  const targetsOf = (bundle: SkillBundle) => bundleTargets(bundle, home, () => targets);
  const now = env.now ?? (() => new Date());
  const stateDir = values["state-dir"] ?? defaultStateDir();
  const notify = (): Promise<unknown> => (env.notify ?? notifyHost)(stateDir);
  const each = async <A extends string>(
    run: (bundle: SkillBundle) => Promise<readonly { dir: string; action: A | "failed"; error?: string }[]>,
    words: (bundle: SkillBundle) => Readonly<Record<A, string>>,
  ): Promise<Line[]> => {
    const lines: Line[] = [];
    for (const bundle of bundles) {
      // oxlint-disable-next-line no-await-in-loop -- one skill after another, in the order they are reported
      for (const { dir, action: done, error } of await run(bundle)) {
        const where = `${dir}/${bundle.name}`;
        lines.push(
          done === "failed" ? failedLine(where, error) : { dir: where, text: words(bundle)[done], failed: false },
        );
      }
    }
    return lines;
  };
  switch (action) {
    case "status": {
      const status = await agentSkill(bundles, targetsOf, now, memoryUpdateStore()).status();
      out(values.json ? `${JSON.stringify(status, null, 2)}\n` : statusLines(status));
      return 0;
    }
    case "install": {
      try {
        if (bundles.every((bundle) => bundle.files.length === 0)) throw new NoBundledSkill();
        const lines = await each(
          (bundle) => installSkill(bundle, targetsOf(bundle), now),
          (bundle) => ({
            written: `installed v${bundle.version}`,
            updated: `updated to v${bundle.version}`,
            unchanged: "already current",
            edited: "left alone: it was changed by hand since it was installed",
            foreign: "left alone: a skill this host did not write is there",
            waiting: "waits until no omo session is open",
          }),
        );
        if (values.dir.length > 0) recordSkillDirs(stateDir, targets);
        return report(lines, out);
      } catch (error) {
        if (!(error instanceof NoBundledSkill)) throw error;
        out(`${error.message}; nothing was installed\n`);
        return 1;
      } finally {
        await notify();
      }
    }
    case "uninstall":
      try {
        const lines = await each(
          (bundle) => uninstallSkill(bundle, targetsOf(bundle)),
          () => ({ removed: "removed", missing: "not installed", foreign: "left alone: this host did not write it" }),
        );
        if (values.dir.length > 0) forgetSkillDirs(stateDir, targets);
        return report(lines, out);
      } finally {
        await notify();
      }
    default:
      throw new Error(action === undefined ? "skill wants install, status or uninstall" : `unknown skill ${action}`);
  }
}
