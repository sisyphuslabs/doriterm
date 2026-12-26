import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostAgentSkill, skillCommand } from "../commands/skill.ts";
import { MARKER_FILE, type SkillBundle } from "./agent-skill.ts";
import { BUNDLED_FOR_AGENTS, BUNDLED_OMO_EXTENSION } from "./bundled.ts";
import { omoExtensionTargets } from "./skill-targets.ts";

const skill = (version: string): SkillBundle => ({
  name: "doriterm",
  version,
  files: [{ path: "SKILL.md", text: `---\nname: doriterm\n---\n${version}\n` }],
});
const extension = (version: string): SkillBundle => ({
  name: "doriterm-dsp",
  version,
  kind: "omo-extension",
  files: [{ path: "index.ts", text: `export default () => "${version}";\n` }],
});
const now = () => new Date("2026-12-22T00:00:00.000Z");

let root: string;
let home: string;
let omoAgent: string;
let savedAgentDir: string | undefined;
beforeEach(() => {
  savedAgentDir = process.env["OMO_CODING_AGENT_DIR"];
  delete process.env["OMO_CODING_AGENT_DIR"];
  root = mkdtempSync(join(tmpdir(), "dh-omo-extension-"));
  home = join(root, "home");
  omoAgent = join(home, ".omo", "agent");
  mkdirSync(home);
});
afterEach(() => {
  if (savedAgentDir !== undefined) process.env["OMO_CODING_AGENT_DIR"] = savedAgentDir;
  rmSync(root, { recursive: true, force: true });
});

const install = (version: string) =>
  skillCommand(["install", "--state-dir", join(root, "state")], () => undefined, {
    bundles: [skill(version), extension(version)],
    home,
    now,
    notify: async () => 0,
  });

describe("where an omo extension goes", () => {
  test("nowhere while omo is not set up, and under omo's agent directory once it is", () => {
    expect(omoExtensionTargets(home, {})).toEqual([]);
    mkdirSync(omoAgent, { recursive: true });
    expect(omoExtensionTargets(home, {}).map((target) => target.shown)).toEqual(["~/.omo/agent/extensions"]);
  });

  test("OMO_CODING_AGENT_DIR names the agent directory omo uses", () => {
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    expect(omoExtensionTargets(home, { OMO_CODING_AGENT_DIR: elsewhere }).map((target) => target.path)).toEqual([
      join(elsewhere, "extensions"),
    ]);
  });
});

describe("skill install with the omo extension", () => {
  test("writes the extension where omo loads it, beside the skill", async () => {
    mkdirSync(omoAgent, { recursive: true });

    expect(await install("0.1.37")).toBe(0);

    const dir = join(omoAgent, "extensions", "doriterm-dsp");
    expect(readFileSync(join(dir, "index.ts"), "utf8")).toContain("0.1.37");
    expect(existsSync(join(dir, MARKER_FILE))).toBe(true);
    expect(readFileSync(join(home, ".agents", "skills", "doriterm", "SKILL.md"), "utf8")).toContain("0.1.37");
  });

  test("leaves omo's directory alone when omo is not set up, and still installs the skill", async () => {
    expect(await install("0.1.37")).toBe(0);

    expect(existsSync(join(home, ".omo"))).toBe(false);
    expect(existsSync(join(home, ".agents", "skills", "doriterm", "SKILL.md"))).toBe(true);
  });

  test("a running host updates the extension an older host wrote, and not one changed by hand", async () => {
    mkdirSync(omoAgent, { recursive: true });
    await install("0.1.36");
    const file = join(omoAgent, "extensions", "doriterm-dsp", "index.ts");

    await hostAgentSkill(undefined, home, [extension("0.1.37")]).refreshOutdated();
    expect(readFileSync(file, "utf8")).toContain("0.1.37");

    writeFileSync(file, "export default () => 'mine';\n");
    await hostAgentSkill(undefined, home, [extension("0.1.38")]).refreshOutdated();
    expect(readFileSync(file, "utf8")).toContain("mine");
  });

  test("a newer host with the same files writes nothing: omo would reload the extension in every open session (#5249)", async () => {
    mkdirSync(omoAgent, { recursive: true });
    await install("0.1.36");
    const dir = join(omoAgent, "extensions", "doriterm-dsp");
    const seen = () =>
      [dir, join(dir, "index.ts"), join(dir, MARKER_FILE)].map((path) => {
        const { ino, mtimeMs, ctimeMs } = statSync(path);
        return { ino, mtimeMs, ctimeMs };
      });
    const before = seen();
    const newer = hostAgentSkill(undefined, home, [{ ...extension("0.1.36"), version: "0.1.37" }]);

    await newer.refreshOutdated();

    expect(seen()).toEqual(before);
    const status = await newer.status();
    expect(status.dirs.map((each) => each.state)).toEqual(["installed"]);

    // Changed by hand, it is still no update left undone: this host has nothing new for it.
    writeFileSync(join(dir, "index.ts"), "export default () => 'mine';\n");
    await newer.refreshOutdated();
    expect((await newer.status()).update?.kept ?? []).toEqual([]);
  });

  test("the status names the extension beside the skill, with the directory it is in", async () => {
    mkdirSync(omoAgent, { recursive: true });
    await install("0.1.37");

    const status = await hostAgentSkill(undefined, home, [skill("0.1.37"), extension("0.1.37")]).status();

    expect(status.skills?.map((each) => [each.name, each.dirs.map((dir) => `${dir.dir}:${dir.state}`)])).toEqual([
      ["doriterm", ["~/.agents/skills:installed"]],
      ["doriterm-dsp", ["~/.omo/agent/extensions:installed"]],
    ]);
  });
});

describe("the extension this host carries", () => {
  test("is an omo extension with an index.ts omo can load, and is one of what a host installs for agents", () => {
    expect(BUNDLED_OMO_EXTENSION).toMatchObject({ name: "doriterm-dsp", kind: "omo-extension" });
    expect(BUNDLED_OMO_EXTENSION.files.some((file) => file.path === "index.ts")).toBe(true);
    expect(BUNDLED_FOR_AGENTS.map((bundle) => bundle.name)).toEqual(["doriterm", "doriterm-dsp"]);
  });
});
