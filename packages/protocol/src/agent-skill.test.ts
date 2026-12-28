import { describe, expect, test } from "bun:test";
import { parseSkillStatus, type SkillDirStatus, type SkillStatus, skillsOf } from "./agent-skill.ts";

const OLD: SkillStatus = { bundled: "0.1.36", dirs: [{ dir: "~/.agents/skills", state: "foreign" }] };

describe("a skill status across host versions", () => {
  test("an older host's status reads as the one doriterm skill, with no reason and no update", () => {
    const status = parseSkillStatus(OLD);

    expect(status).toEqual(OLD);
    expect(status === undefined ? [] : skillsOf(status)).toEqual([{ name: "doriterm", ...OLD }]);
  });

  test("a newer host's status keeps its top-level doriterm row for an older reader, and adds skills and update", () => {
    const dirs: SkillDirStatus[] = [{ dir: "~/.agents/skills", state: "foreign", version: "0.1.36", kept: "edited" }];
    const status = parseSkillStatus({
      bundled: "0.1.37",
      dirs,
      skills: [
        { name: "doriterm", bundled: "0.1.37", dirs },
        { name: "extra", bundled: "0.1.37", dirs: [{ dir: "~/.agents/skills", state: "missing" }] },
      ],
      update: {
        id: "u1",
        at: "2026-12-04T00:00:00.000Z",
        version: "0.1.37",
        updated: [],
        kept: [{ skill: "doriterm", dir: "~/.agents/skills", kept: "edited" }],
      },
    });

    expect(status?.dirs).toEqual(dirs);
    expect(status?.skills?.map((skill) => skill.name)).toEqual(["doriterm", "extra"]);
    expect(status?.update?.kept).toEqual([{ skill: "doriterm", dir: "~/.agents/skills", kept: "edited" }]);
  });

  test("a waiting reason reads with the copy still outdated, and a status from a host without one reads as before", () => {
    const waiting: SkillDirStatus = {
      dir: "~/.omo/agent/extensions",
      state: "outdated",
      version: "0.1.36",
      waiting: "open-session",
    };
    expect(parseSkillStatus({ bundled: "0.1.37", dirs: [{ ...waiting }] })).toEqual({
      bundled: "0.1.37",
      dirs: [waiting],
    });
    expect(parseSkillStatus(OLD)).toEqual(OLD);
    expect(
      parseSkillStatus({
        bundled: "0.1.37",
        dirs: [{ dir: "~/.omo/agent/extensions", state: "outdated", waiting: "some-future-reason" }],
      }),
    ).toEqual({
      bundled: "0.1.37",
      dirs: [{ dir: "~/.omo/agent/extensions", state: "outdated" }],
    });
  });

  test("a reason or a skills list this reader cannot read drops only that part, never the status", () => {
    const status = parseSkillStatus({
      ...OLD,
      dirs: [{ dir: "~/.agents/skills", state: "foreign", kept: "something-new" }],
      skills: [{ name: 3 }],
      update: { id: "u1" },
    });

    expect(status).toEqual({ bundled: "0.1.36", dirs: [{ dir: "~/.agents/skills", state: "foreign" }] });
  });
});
