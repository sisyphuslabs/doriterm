import { describe, expect, test } from "bun:test";
import { HOST_VERSION } from "../host-types.ts";
import { BUNDLED_SKILLS } from "../commands/skill.ts";
import { frontmatterVersion, SOURCE_VERSION, stampVersion } from "./skill-version.ts";

const frontmatter = (text: string): unknown => Bun.YAML.parse(/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "");

describe("a skill's version in its SKILL.md", () => {
  test.each([
    ["no metadata", '---\nname: x\ndescription: "d"\n---\nbody\n'],
    ["metadata without a version", "---\nname: x\nmetadata:\n  owner: me\n---\nbody\n"],
    ["metadata with the source placeholder", `---\nname: x\nmetadata:\n  version: "${SOURCE_VERSION}"\n---\nbody\n`],
  ])("%s: stamped, the body and the other fields kept", (_, text) => {
    const stamped = stampVersion(text, "0.1.37");

    expect(frontmatterVersion(stamped)).toBe("0.1.37");
    expect(frontmatter(stamped)).toMatchObject({ name: "x" });
    expect(stamped.endsWith("body\n")).toBe(true);
    expect(stampVersion(stamped, "0.1.37")).toBe(stamped);
  });

  test("a file without frontmatter is left as it is, and reads no version", () => {
    expect(stampVersion("just text\n", "0.1.37")).toBe("just text\n");
    expect(frontmatterVersion("just text\n")).toBeUndefined();
  });

  test("every skill the host carries says the host's version, still parses, and leaves its tests behind", () => {
    expect(BUNDLED_SKILLS.map((skill) => skill.name)).toEqual(["doriterm", "doriterm-ultimate"]);
    for (const skill of BUNDLED_SKILLS) {
      const text = skill.files.find((file) => file.path === "SKILL.md")?.text ?? "";
      expect(frontmatter(text)).toMatchObject({ name: skill.name, metadata: { version: HOST_VERSION } });
      expect(skill.files.filter((file) => /^(?:evals|scripts\/(?:tests|tools|lint))\//.test(file.path))).toEqual([]);
    }
    expect(BUNDLED_SKILLS[1]?.files.some((file) => file.path === "scripts/sdk.ts")).toBe(true);
  });
});
