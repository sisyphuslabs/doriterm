import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostAgentSkill, skillCommand } from "../commands/skill.ts";
import { managedTargets } from "./skill-dirs.ts";

const files = (version: string) => [{ path: "SKILL.md", text: `---\nname: doriterm\n---\n${version}\n` }];
const bundle = (version: string) => ({ name: "doriterm", version, files: files(version) });
const now = () => new Date("2026-12-04T00:00:00.000Z");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dh-skill-dirs-"));
  mkdirSync(join(root, "home"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("a directory skill install --dir named", () => {
  test("is updated by the running host after the app updated, as the defaults are", async () => {
    const custom = join(root, "custom");
    const state = join(root, "state");
    const run = (args: readonly string[]) =>
      skillCommand(args, () => undefined, {
        bundles: [bundle("0.1.36")],
        home: join(root, "home"),
        now,
        notify: async () => 0,
      });
    await run(["install", "--dir", custom, "--state-dir", state]);
    const host = hostAgentSkill(state, join(root, "home"), [bundle("0.1.37")]);

    await host.refreshOutdated();

    expect(readFileSync(join(custom, "doriterm", "SKILL.md"), "utf8")).toContain("0.1.37");
  });

  test("is forgotten once uninstall --dir emptied it, and the defaults stay", async () => {
    const custom = join(root, "custom");
    const state = join(root, "state");
    const run = (args: readonly string[]) =>
      skillCommand(args, () => undefined, {
        bundles: [bundle("0.1.36")],
        home: join(root, "home"),
        now,
        notify: async () => 0,
      });
    await run(["install", "--dir", custom, "--state-dir", state]);
    await run(["uninstall", "--dir", custom, "--state-dir", state]);

    expect(managedTargets(join(root, "home"), state).map((target) => target.shown)).toEqual(["~/.agents/skills"]);
  });

  test("an unreadable record is no directory, and the defaults still apply", () => {
    mkdirSync(join(root, "state"));
    writeFileSync(join(root, "state", "skill-dirs.json"), "{not json");

    expect(managedTargets(join(root, "home"), join(root, "state")).map((target) => target.shown)).toEqual([
      "~/.agents/skills",
    ]);
  });
});
