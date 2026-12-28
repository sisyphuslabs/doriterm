// The skill's own documents, read from the folder this file is installed in when they are asked for:
// the command line and the MCP server print them, so no second copy has to be kept in step.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Guide = {
  readonly topic: string;
  /** The document's own first heading. */
  readonly title: string;
  readonly text: string;
};

const SKILL_ROOT = join(import.meta.dir, "..", "..");

/** SKILL.md under the name an agent asks for it by. */
const START = "start";

// references/hc.md only answers links from before the SDK: it guides nobody.
const LEFT_OUT = new Set(["hc"]);

const guideAt = (topic: string, path: string): Guide => {
  const text = readFileSync(path, "utf8");
  return { topic, title: /^# (.+)$/m.exec(text)?.[1] ?? topic, text };
};

/** Every guide of the skill installed at `root`: where to start, then the references by name. */
export const readGuides = (root: string = SKILL_ROOT): readonly Guide[] => {
  const references = join(root, "references");
  const topics = readdirSync(references)
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice(0, -".md".length))
    .filter((topic) => !LEFT_OUT.has(topic))
    .toSorted();
  return [
    guideAt(START, join(root, "SKILL.md")),
    ...topics.map((topic) => guideAt(topic, join(references, `${topic}.md`))),
  ];
};

/** The lines of the guides that name the SDK call `dt.<name>`. */
export const linesNaming = (
  guides: readonly Guide[],
  name: string,
): readonly { readonly topic: string; readonly line: string }[] => {
  const call = `dt.${name}`;
  // `dt.browser.open` must not match `dt.browser.openTab`.
  const names = (line: string): boolean =>
    line.split(call).some((after, index) => index > 0 && !/^[\w.]/.test(after));
  return guides.flatMap(({ topic, text }) =>
    text
      .split("\n")
      .filter(names)
      .map((line) => ({ topic, line: line.trim() })),
  );
};
