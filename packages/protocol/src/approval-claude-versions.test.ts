import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { liveScreen } from "./approval-live.ts";
import { cutShort, drawnInPart, readScreenPrompt } from "./approval-screen.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import { CLAUDE_BLOCKED, terminalAt } from "./testing/approval-terminal.ts";

/** Claude Code's own screens, as recorded: `<version>-<columns>x<rows>-bash-<n>lines-<who came first>.txt`. */
const RECORDED = `${import.meta.dir}/testing/claude-screens`;
const recorded = readdirSync(RECORDED);
const screens = recorded
  .filter((name) => /-bash-\d+lines-/.test(name))
  .map((name) => ({
    name,
    columns: Number(/-(\d+)x/.exec(name)?.[1]),
    lines: Number(/-bash-(\d+)lines/.exec(name)?.[1]),
    screen: readFileSync(`${RECORDED}/${name}`, "utf8"),
  }));
const whole = screens.filter(({ screen }) => !/^ ↑ \d+ more lines?$/m.test(screen));
const part = screens.filter((each) => !whole.includes(each));
const read = (screen: string) => readScreenPrompt("claude-code", screen);
const LAST = "tab to amend · esc to cancel";

test("both kinds are recorded, at a wide screen's size and a phone's", () => {
  expect(
    whole
      .filter(({ name, columns }) => name.startsWith("2.1.356-") && columns === 200)
      .map(({ lines }) => lines)
      .toSorted((a, b) => a - b),
  ).toEqual([1, 2, 3, 4, 5, 6, 8, 12, 18, 24, 30]);
  expect(whole.some(({ columns }) => columns === 36)).toBe(true);
  expect(part.length).toBeGreaterThan(0);
});

test.each(whole)("$name: the whole command, line for line, and every row", ({ lines, screen }) => {
  const prompt = read(screen);
  const command = prompt?.command.split("\n") ?? [];
  expect(command.map((line) => line.replace(/^touch probe-q\w+-/, ""))).toEqual(
    Array.from({ length: lines }, (_, index) => `${index + 1}.txt`),
  );
  expect(prompt?.asks).toBe("wants to run");
  expect(prompt?.options.map((row) => [row.id, row.declines])).toEqual([
    ["1", false],
    ["2", false],
    ["3", false],
    ["4", true],
  ]);
});

/** The recorded screen of one question at one size. */
const at = (size: string, what: string) => {
  const name = recorded.find((each) => each.startsWith(`2.1.356-${size}-${what}-`));
  if (name === undefined) throw new Error(`no ${size} ${what}`);
  return readFileSync(`${RECORDED}/${name}`, "utf8");
};
const brief = (screen: string) => {
  const prompt = read(screen);
  return (
    prompt && [prompt.asks, prompt.question, prompt.command, prompt.body.split("\n").length, prompt.options.length]
  );
};

describe("the other permission questions", () => {
  test.each(["200x120", "36x23"])("at %s: a command, a new file and a page to fetch, each whole", (size) => {
    expect(brief(at(size, "bash-1-line-dont-ask-again-prefix"))).toEqual([
      "wants to run",
      "Do you want to proceed?",
      "bun run build",
      1,
      4,
    ]);
    expect(brief(at(size, "write-3-line-file"))).toEqual([
      "wants to create",
      "Do you want to create new-qefc04c5.md?",
      "new-qefc04c5.md",
      3,
      3,
    ]);
    expect(brief(at(size, "webfetch"))).toEqual([
      "asks for permission",
      "Do you want to allow Claude to fetch this content?",
      "url: https://example.com/\nprompt: Read the title",
      size === "36x23" ? 2 : 1,
      3,
    ]);
  });

  test("an edit is whole on a wide screen, and drawn in part on a phone's", () => {
    expect(brief(at("200x120", "edit-1-line"))?.slice(0, 4)).toEqual([
      "wants to edit",
      "Do you want to make this edit to notes.md?",
      "notes.md",
      8,
    ]);
    expect(brief(at("200x120", "edit-40-lines"))?.[3]).toBe(80);
    for (const what of ["edit-1-line", "edit-40-lines", "write-40-line-file"]) {
      expect(read(at("36x23", what))).toBeUndefined();
      expect(drawnInPart("claude-code", at("36x23", what))).toBe(true);
    }
  });

  test("a path wrapped onto a second line stays whole", () => {
    const drawn = at("36x23", "write-3-line-file").replace(
      " new-qefc04c5.md\n\n",
      " a-folder/with-a-long-name/new-\n qefc04c5.md\n\n",
    );
    expect(read(drawn)?.command).toBe("a-folder/with-a-long-name/new-qefc04c5.md");
  });
});

describe("a question whose top the agent left out", () => {
  test.each(part)("$name is not read, and says it is only part", ({ screen }) => {
    expect(read(screen)).toBeUndefined();
    expect(drawnInPart("claude-code", screen)).toBe(true);
    expect(cutShort("claude-code", screen)).toBe(false);
  });

  test.each(part)("$name is not read either with a whole question standing above it", async ({ screen }) => {
    for (const above of whole) expect(read(`${above.screen.trimEnd()}\n${screen}`)).toBeUndefined();
    const asking = terminalAt("t1", CLAUDE_BLOCKED);
    const core = new MemoryApprovalCore(asking, screen);
    core.show(asking, screen, whole[0]?.screen ?? "");
    expect(read((await liveScreen(core, "t1")).screen)).toBeUndefined();
  });
});

describe("a dialog's last line", () => {
  const drawn = whole.find(({ name }) => name.startsWith("2.1.356-200x120-bash-3lines"))?.screen ?? "";

  test.each([
    ["up to 2.1.337", "Esc to cancel · Tab to amend"],
    ["2.1.339 and 2.1.340", "Tab to amend · Esc to cancel"],
    ["from 2.1.341 on", LAST],
  ])("%s is known", (_, line) => {
    expect(read(drawn.replace(LAST, line))?.options).toHaveLength(4);
  });

  test.each([
    "tab to change · esc to cancel",
    "esc to cancel · enter to approve",
    "press esc to cancel",
    "esc cancels",
    "tab to amend",
    "tab to amend | esc to cancel",
  ])("another one is not taken for it: %s", (line) => {
    expect(read(drawn.replace(LAST, line))).toBeUndefined();
  });

  test("its words in the agent's own output are no question", () => {
    expect(
      read(`● Printed by a program\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n ${LAST}\n`),
    ).toBeUndefined();
    expect(read(`● The last line reads\n\n ${LAST}\n`)).toBeUndefined();
  });

  test.each([
    ["an unknown line after the rows", "   4. No\n", "   4. No\n\n Something new here\n"],
    ["a line that is no row between them", "   3. Yes", " and more\n   3. Yes"],
    ["a row left out", "   3. Yes, and switch to auto mode · auto mode handles these prompts for you\n", ""],
  ])("with %s nothing is read", (_, from, to) => {
    expect(drawn).toContain(from);
    expect(read(drawn.replace(from, to))).toBeUndefined();
  });
});
