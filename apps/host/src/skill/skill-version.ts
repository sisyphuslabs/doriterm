import type { SkillFile } from "./bundle-macro.ts";

/**
 * A skill's version lives in its SKILL.md frontmatter as `metadata.version` (the Agent Skills format's free map). The
 * source carries a placeholder; a host build stamps its release version there, so every copy it installs names it.
 */
export const SOURCE_VERSION = "unreleased";

const FRONTMATTER = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const METADATA = /^metadata:[ \t]*$/m;
const VERSION_UNDER_METADATA = /^(metadata:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+version:[ \t]*).*$/m;

/** SKILL.md with `metadata.version` set to `version`; a file without frontmatter is returned as it is. */
export function stampVersion(text: string, version: string): string {
  const match = FRONTMATTER.exec(text);
  if (match === null) return text;
  const head = match[1] ?? "";
  const value = JSON.stringify(version);
  const stamped = VERSION_UNDER_METADATA.test(`${head}\n`)
    ? `${head}\n`.replace(VERSION_UNDER_METADATA, `$1${value}`).slice(0, -1)
    : METADATA.test(head)
      ? head.replace(METADATA, `metadata:\n  version: ${value}`)
      : `${head}\nmetadata:\n  version: ${value}`;
  return `---\n${stamped}\n---\n${text.slice(match[0].length)}`;
}

export const stampSkill = (files: readonly SkillFile[], version: string): SkillFile[] =>
  files.map((file) => (file.path === "SKILL.md" ? { path: file.path, text: stampVersion(file.text, version) } : file));

/** `metadata.version` from a SKILL.md, or undefined when it has none. */
export function frontmatterVersion(text: string): string | undefined {
  const match = FRONTMATTER.exec(text);
  if (match === null) return undefined;
  const parsed: unknown = Bun.YAML.parse(match[1] ?? "");
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const metadata: unknown = Reflect.get(parsed, "metadata");
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const version: unknown = Reflect.get(metadata, "version");
  return typeof version === "string" ? version : undefined;
}
