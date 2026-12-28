// The guides and the calls of this skill, described by the installed files themselves: a topic
// prints its reference document, a call its operation's own definition. Neither needs a core.
import { fail } from "../src/errors.ts";
import { nearest } from "../src/dialect/refusals.ts";
import { linesNaming, readGuides, type Guide } from "../src/guides.ts";
import { isRaw, parseJson, text } from "../src/json.ts";
import { propertiesOf } from "../vendor/surface/flags.ts";
import { command, opHelp } from "../vendor/surface/help.ts";
import { entries, op, type Entry, type Ops } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const CLI = "bun cli.ts";

/** One spelling for `browser.open`, `browser open`, `browser_open` and `dt.browser.open()`. */
const spelled = (name: string): string =>
  name
    .trim()
    .replace(/^dt\./, "")
    .replace(/\(.*$/s, "")
    .replaceAll(/[\s_]+/g, ".")
    .replaceAll("-", "")
    .toLowerCase();

const dotted = ({ path }: Entry): string => path.join(".");

const callList = (calls: readonly Entry[]): string =>
  calls.map((each) => `  ${dotted(each)}: ${each.op.description.split("\n")[0] ?? ""}`).join("\n");

/** The names a call's first word can have: workspace, browser, hc, ... */
const groupsOf = (calls: readonly Entry[]): readonly string[] => [
  ...new Set(calls.flatMap(({ path: [group = "", ...rest] }) => (rest.length > 0 ? [group] : []))),
];

const index = (guides: readonly Guide[], calls: readonly Entry[]): string =>
  [
    "guides:",
    ...guides.map(({ topic, title }) => `  ${topic}: ${title}`),
    "",
    "groups of calls:",
    `  ${groupsOf(calls).join(", ")}`,
    "",
    `${CLI} guide <topic> prints a guide, guide <group> its calls, guide <group>.<call> one call.`,
  ].join("\n");

const naming = (guides: readonly Guide[], name: string): string =>
  linesNaming(guides, name)
    .map(({ topic, line }) => `[${topic}] ${line}`)
    .join("\n");

/** The shortest command line that runs a call: its words and what it cannot go without. */
const example = ({ path, op: { input } }: Entry): string => {
  const required = propertiesOf(input.json).filter((each) => each.required);
  // The command line takes a secret only from a file or stdin.
  const flags = required.some((each) => each.schema["writeOnly"] === true)
    ? ["--input <file>"]
    : required.map(({ flag }) => `--${flag} <${flag}>`);
  return [CLI, command(path), ...flags].join(" ");
};

const describe = (guides: readonly Guide[], call: Entry): string => {
  const said = naming(guides, dotted(call));
  return [
    opHelp(CLI, call.path, call.op),
    `example: ${example(call)}`,
    ...(said === "" ? [] : ["", "in the guides:", said]),
  ].join("\n");
};

const answer = (guides: readonly Guide[], calls: readonly Entry[], about: string): string => {
  const asked = spelled(about);
  const guide = guides.find(({ topic }) => topic === asked);
  if (guide !== undefined) return guide.text;
  const call = calls.find((each) => spelled(dotted(each)) === asked);
  if (call !== undefined) return describe(guides, call);
  const group = calls.filter((each) => spelled(dotted(each)).startsWith(`${asked}.`));
  if (group.length > 0) return callList(group);
  // A call only the SDK has is described where the guides name it.
  const said = naming(guides, about.trim().replace(/^dt\./, "").replace(/\(.*$/s, ""));
  if (said !== "") return said;
  const near = nearest(asked, [
    ...guides.map(({ topic }) => topic),
    ...groupsOf(calls),
    ...calls.map(dotted),
  ]);
  throw fail(
    "not_found",
    "no_guide",
    `no guide or call is named ${about}`,
    `${near === undefined ? "" : `did you mean ${near}? `}guide without a name lists every topic and group`,
  );
};

/** `guide`, over every other operation of the surface. */
export const guideOp = (ops: Ops) =>
  op({
    description:
      "Print a guide of this skill from its installed files, or describe one call with its input. Without a name, lists the topics and the groups of calls. Works with no core running.",
    input: s.object({
      about: s.optional(
        s.string({
          description:
            "A topic (browser), a group of calls (workspace) or one call (browser.open, browser_open).",
        }),
      ),
    }),
    annotations: { readOnly: true, idempotent: true },
    run: ({ about }) => {
      const guides = readGuides();
      const calls = entries(ops);
      return {
        text:
          about === undefined || about.trim() === ""
            ? index(guides, calls)
            : answer(guides, calls, about),
      };
    },
  });

/** `guide browser open` as the flag the command line reads; any other command as given. */
export const guideArgv = (argv: readonly string[]): readonly string[] => {
  const [first, ...words] = argv;
  return first !== "guide" || words.length === 0 || words.some((word) => word.startsWith("-"))
    ? argv
    : ["guide", "--about", words.join(" ")];
};

/** What the terminal shows for `guide`: its text itself, not the JSON that carries it. */
export const guideShown = (argv: readonly string[], printed: string): string => {
  if (argv[0] !== "guide") return printed;
  const answered = parseJson(printed);
  return (isRaw(answered) ? text(answered, "text") : undefined) ?? printed;
};
