import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installSkill, type SkillBundle, type SkillTarget } from "./agent-skill.ts";
import { agentSkill } from "./skill-host.ts";
import { fileUpdateStore, updateOf } from "./skill-update.ts";

const files = (body: string) => [
  { path: "SKILL.md", text: `---\nname: doriterm\n---\n${body}\n` },
  { path: "references/hc.md", text: `hc ${body}\n` },
];
const skill = (name: string, version: string, body = version): SkillBundle => ({ name, version, files: files(body) });
const clock = () => new Date("2026-12-04T00:00:00.000Z");
const later = () => new Date("2026-12-05T00:00:00.000Z");

let root: string;
let agents: SkillTarget;
let claude: SkillTarget;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dh-skill-update-"));
  agents = { path: join(root, "agents"), shown: "~/.agents/skills" };
  claude = { path: join(root, "claude"), shown: "~/.claude/skills" };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const at = (target: SkillTarget, name: string, path: string) => join(target.path, name, path);

describe("an update after the app updated", () => {
  test("an unchanged copy is updated, a copy changed by hand and one no host wrote stay byte for byte, each named", async () => {
    await installSkill(skill("doriterm", "0.1.36"), [agents, claude], clock);
    writeFileSync(at(claude, "doriterm", "references/hc.md"), "my own notes\n");
    mkdirSync(join(root, "clone"));
    writeFileSync(join(root, "clone", "SKILL.md"), "---\nname: doriterm-ultimate\n---\nfrom git\n");
    mkdirSync(agents.path, { recursive: true });
    symlinkSync(join(root, "clone"), join(agents.path, "doriterm-ultimate"));
    const store = fileUpdateStore(root);
    const host = agentSkill(
      [skill("doriterm", "0.1.37"), skill("doriterm-ultimate", "0.1.37")],
      () => [agents, claude],
      clock,
      store,
    );

    await host.refreshOutdated();

    expect(readFileSync(at(agents, "doriterm", "SKILL.md"), "utf8")).toContain("0.1.37");
    expect(readFileSync(at(claude, "doriterm", "references/hc.md"), "utf8")).toBe("my own notes\n");
    expect(readFileSync(join(root, "clone", "SKILL.md"), "utf8")).toContain("from git");
    expect((await host.status()).update).toEqual({
      id: "0.1.37@2026-12-04T00:00:00.000Z",
      at: "2026-12-04T00:00:00.000Z",
      version: "0.1.37",
      updated: [{ skill: "doriterm", dir: "~/.agents/skills" }],
      kept: [
        { skill: "doriterm", dir: "~/.claude/skills", kept: "edited" },
        { skill: "doriterm-ultimate", dir: "~/.agents/skills", kept: "unmanaged" },
      ],
    });
    expect((await host.status()).skills?.[0]?.dirs[1]).toEqual({
      dir: "~/.claude/skills",
      state: "foreign",
      version: "0.1.36",
      kept: "edited",
    });
  });

  test("a link the person added inside an installed copy makes it theirs: an update leaves the folder and the link", async () => {
    await installSkill(skill("doriterm", "0.1.36"), [agents], clock);
    writeFileSync(join(root, "notes.md"), "mine\n");
    symlinkSync(join(root, "notes.md"), at(agents, "doriterm", "references/notes.md"));
    const host = agentSkill([skill("doriterm", "0.1.37")], () => [agents], clock);

    await host.refreshOutdated();

    expect(readFileSync(at(agents, "doriterm", "references/notes.md"), "utf8")).toBe("mine\n");
    expect((await host.status()).dirs).toEqual([
      { dir: "~/.agents/skills", state: "foreign", version: "0.1.36", kept: "edited" },
    ]);
  });

  test("a restart with nothing new keeps the same report, so the app shows it once", async () => {
    await installSkill(skill("doriterm", "0.1.36"), [agents], clock);
    writeFileSync(at(agents, "doriterm", "SKILL.md"), "mine\n");
    const first = agentSkill([skill("doriterm", "0.1.37")], () => [agents], clock, fileUpdateStore(root));
    await first.refreshOutdated();
    const restarted = agentSkill([skill("doriterm", "0.1.37")], () => [agents], later, fileUpdateStore(root));

    await restarted.refreshOutdated();

    expect((await restarted.status()).update?.id).toBe("0.1.37@2026-12-04T00:00:00.000Z");
  });

  test("a copy an older host wrote and nobody changed reads outdated, not changed by hand", async () => {
    await installSkill(skill("doriterm", "0.1.36"), [agents], clock);
    const host = agentSkill([skill("doriterm", "0.1.37")], () => [agents], clock);

    expect((await host.status()).dirs).toEqual([{ dir: "~/.agents/skills", state: "outdated", version: "0.1.36" }]);
  });

  test("an edited copy at the version this host carries is no skipped update", async () => {
    await installSkill(skill("doriterm", "0.1.37"), [agents], clock);
    writeFileSync(at(agents, "doriterm", "SKILL.md"), "mine\n");

    expect(await installSkill(skill("doriterm", "0.1.37"), [agents], clock, true)).toEqual([
      { dir: "~/.agents/skills", action: "unchanged" },
    ]);
  });
});

describe("what counts as a new update", () => {
  const updated = { skill: "doriterm", results: [{ dir: "~/.agents/skills", action: "updated" as const }] };
  const kept = { skill: "doriterm", results: [{ dir: "~/.agents/skills", action: "foreign" as const }] };
  const previous = { id: "0.1.37@x", at: "2026-12-03T00:00:00.000Z", version: "0.1.37", updated: [], kept: [] };

  test("an updated copy is always new", () => {
    expect(updateOf([updated], "0.1.37", previous, clock())?.updated).toEqual([
      { skill: "doriterm", dir: "~/.agents/skills" },
    ]);
  });

  test("a kept copy is new once per version, and nothing at all is never new", () => {
    expect(updateOf([kept], "0.1.37", undefined, clock())?.kept).toHaveLength(1);
    expect(updateOf([kept], "0.1.37", previous, clock())).toBeUndefined();
    expect(updateOf([], "0.1.38", previous, clock())).toBeUndefined();
  });
});
