import { describe, expect, test } from "bun:test";
import type { SkillUpdate } from "@doriface/protocol";
import type { StorageLike } from "../storage/guarded.ts";
import { RECENT_MS, skillNotice, unannounced } from "./skill-update-toast.ts";

const AT = "2026-12-04T00:00:00.000Z";
const NOW = Date.parse(AT) + 60_000;

const update = (over: Partial<SkillUpdate> = {}): SkillUpdate => ({
  id: `0.1.37@${AT}`,
  at: AT,
  version: "0.1.37",
  updated: [{ skill: "doriterm", dir: "~/.agents/skills" }],
  kept: [],
  ...over,
});

const memory = (): StorageLike => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
};

describe("what the toast says", () => {
  test("an update that left nothing out is a success naming what it updated", () => {
    expect(skillNotice(update(), null)).toEqual({
      type: "success",
      title: "Agent skills updated to v0.1.37",
      description: "Updated: Agent skill in ~/.agents/skills.",
    });
  });

  test("a copy changed by hand or one Doriterm did not install makes it a warning that says why each was left", () => {
    const notice = skillNotice(
      update({
        kept: [
          { skill: "doriterm", dir: "~/.claude/skills", kept: "edited" },
          { skill: "doriterm-ultimate", dir: "~/.agents/skills", kept: "unmanaged" },
        ],
      }),
      "build-1",
    );

    expect(notice).toEqual({
      type: "warning",
      title: "Agent skills on build-1 updated to v0.1.37",
      description:
        "Updated: Agent skill in ~/.agents/skills. " +
        "Not updated, since you changed it: Agent skill in ~/.claude/skills. " +
        "Not updated, since Doriterm did not install it: SDK skill in ~/.agents/skills.",
    });
  });

  test("an update that updated nothing says so in its title", () => {
    const kept = [{ skill: "doriterm", dir: "~/.agents/skills", kept: "edited" as const }];
    expect(skillNotice(update({ updated: [], kept }), null).title).toBe("Agent skills not updated to v0.1.37");
  });
});

describe("which updates are announced", () => {
  test("each update once on this device, a second render and another core's toast kept apart", () => {
    const storage = memory();
    const entry = { machine: null, key: "local", update: update() };
    const one = [entry];

    expect(unannounced("core-a", one, NOW, storage)).toHaveLength(1);
    expect(unannounced("core-a", one, NOW, storage)).toEqual([]);
    expect(unannounced("core-b", one, NOW, storage)).toHaveLength(1);
    expect(unannounced("core-a", [{ ...entry, update: update({ id: "0.1.38@x" }) }], NOW, storage)).toHaveLength(1);
  });

  test("a recent update shown once is not shown again however many others came after it", () => {
    const storage = memory();
    const first = { machine: null, key: "local", update: update() };
    unannounced("core-a", [first], NOW, storage);
    const others = Array.from({ length: 80 }, (_, index) => ({
      machine: `m${index}`,
      key: `m${index}`,
      update: update({ id: `u${index}` }),
    }));
    unannounced("core-a", others, NOW, storage);

    expect(unannounced("core-a", [first], NOW, storage)).toEqual([]);
  });

  test("an update older than a week, or one with no readable time, is not news to a device that never saw it", () => {
    const entry = { machine: null, key: "local", update: update() };
    const old = [entry];
    expect(unannounced("core-a", old, Date.parse(AT) + RECENT_MS + 1, memory())).toEqual([]);
    expect(unannounced("core-a", [{ ...entry, update: update({ at: "never" }) }], NOW, memory())).toEqual([]);
  });
});
