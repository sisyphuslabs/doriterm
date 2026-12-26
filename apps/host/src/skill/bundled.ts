import { HOST_VERSION } from "../host-types.ts";
import type { SkillBundle } from "./agent-skill.ts";
import { readExtensionSource, readSkillSource } from "./bundle-macro.ts" with { type: "macro" };
import { stampSkill } from "./skill-version.ts";

const bundle = (name: string, files: ReturnType<typeof readSkillSource>): SkillBundle => ({
  name,
  version: HOST_VERSION,
  files: stampSkill(files, HOST_VERSION),
});

/**
 * The skills this host build carries, as they were when it was built, each stamped with the host's version:
 * `skills/doriterm`, the hc command line and the Doriterm SDK in one skill.
 */
export const BUNDLED_SKILLS: readonly SkillBundle[] = [bundle("doriterm", readSkillSource("doriterm"))];

/** The `doriterm` skill: the one the MCP server attaches as resources. */
export const BUNDLED_SKILL: SkillBundle = BUNDLED_SKILLS[0] ?? bundle("doriterm", []);

/** `extensions/doriterm-dsp`: the omo extension that draws omo's conversation in a Doriterm pane. */
export const BUNDLED_OMO_EXTENSION: SkillBundle = {
  ...bundle("doriterm-dsp", readExtensionSource("doriterm-dsp")),
  kind: "omo-extension",
};

/** Everything a host installs for the agents on a machine: its skills and the omo extension. */
export const BUNDLED_FOR_AGENTS: readonly SkillBundle[] = [...BUNDLED_SKILLS, BUNDLED_OMO_EXTENSION];
