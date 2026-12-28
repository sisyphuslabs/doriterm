import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { answerApproval } from "./approval-answer.ts";
import { readApproval } from "./approval-live.ts";
import { cutShort, drawnInPart, readScreenPrompt } from "./approval-screen.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import { terminalAt } from "./testing/approval-terminal.ts";

const RECORDED = `${import.meta.dir}/testing/claude-screens`;
const names = readdirSync(RECORDED);
/** Claude Code's own screen, as recorded: `<version>-<columns>x<rows>-<what>`. */
const screen = (name: string) => readFileSync(`${RECORDED}/${name}.txt`, "utf8");
const read = (text: string) => readScreenPrompt("claude-code", text);
const rows = (name: string) =>
  read(screen(name))?.options.map((row) => [row.id, row.label, row.checked, row.typed, row.declines]);
const BOTH = ["200x120", "36x23"];

describe("a question to choose from", () => {
  test.each([
    "2.1.340-200x120-question-single-choice-no-phone-yet",
    "2.1.340-36x23-question-single-choice-question-first",
    "2.1.356-200x120-question-single-choice-no-phone-yet",
    "2.1.356-36x23-question-single-choice-question-first",
  ])("%s: the question, its rows and the one for own words", (name) => {
    expect(read(screen(name))).toMatchObject({
      kind: "question",
      question: "Which database should it use?",
      multi: false,
      cursor: "1",
      typing: false,
      cancel: { key: "esc" },
    });
    expect(read(screen(name))?.step).toBeUndefined();
    expect(rows(name)).toEqual([
      ["1", "Postgres", undefined, false, false],
      ["2", "SQLite", undefined, false, false],
      ["3", "Type something else", undefined, true, false],
    ]);
  });

  test.each(BOTH)("at %s: the row for own words is open once the cursor is on it", (size) => {
    expect(read(screen(`2.1.356-${size}-ask-typed-open`))).toMatchObject({ cursor: "3", typing: true });
  });

  test.each(BOTH)("at %s: boxes, and whether the cursor is on Submit", (size) => {
    const before = size === "36x23" ? "boxes" : "boxes-checked";
    expect(read(screen(`2.1.356-${size}-ask-${before}`))).toMatchObject({
      multi: true,
      confirm: "enter",
      ready: false,
    });
    const on = read(screen(`2.1.356-${size}-ask-boxes-submit`));
    expect(on).toMatchObject({ multi: true, submit: "right", confirm: "enter", ready: true });
    expect(on?.options.map((row) => [row.label, row.checked])).toEqual([
      ["Lint", true],
      ["Types", false],
      ["Unit", false],
    ]);
  });

  test.each(names.filter((name) => name.includes("-ask-own-")))(
    "%s: with own words in it, it is answered there",
    (name) => {
      expect(read(screen(name.replace(/\.txt$/, "")))).toBeUndefined();
    },
  );

  test.each(BOTH)("at %s: several questions, one step each, then the answers under review", (size) => {
    const titles = ["Runtime", "Checks", "Submit"];
    expect(read(screen(`2.1.356-${size}-ask-steps-first`))).toMatchObject({
      question: "Which Runtime now?",
      step: { index: 1, count: 3, titles },
    });
    const boxes = read(screen(`2.1.356-${size}-ask-steps-boxes`));
    expect(boxes).toMatchObject({ multi: true, submit: "right", step: { index: 2, count: 3, titles } });
    expect(boxes?.confirm).toBeUndefined();
    const review = size === "36x23" ? "steps-review" : "steps-boxes-right";
    expect(read(screen(`2.1.356-${size}-ask-${review}`))).toMatchObject({
      asks: "asks to submit your answers",
      body: "Runtime:  Two\nChecks:   Lint",
      step: { index: 3, count: 3, titles },
    });
    expect(rows(`2.1.356-${size}-ask-${review}`)).toEqual([
      ["1", "Submit answers", undefined, false, false],
      ["2", "Cancel", undefined, false, true],
    ]);
  });
});

describe("a plan", () => {
  test.each([
    "2.1.340-200x120-plan-short-no-phone-yet",
    "2.1.340-36x23-plan-short-question-first",
    "2.1.356-200x120-plan-short-no-phone-yet",
    "2.1.356-36x23-plan-short-question-first",
  ])("%s: the whole plan and its rows", (name) => {
    expect(read(screen(name))).toMatchObject({ kind: "plan", question: "Would you like to proceed?" });
    expect(read(screen(name))?.body).toContain("1. Read the notes\n2. Change line 3\n3. Run the check");
    expect(rows(name)).toEqual([
      ["1", "Yes, and use auto mode", undefined, false, false],
      ["2", "Yes, manually approve edits", undefined, false, false],
      ["3", "Tell Claude what to change", undefined, true, false],
    ]);
  });

  test("a long one on a wide screen is whole, to its last step", () => {
    expect(read(screen("2.1.356-200x120-plan-40-steps-no-phone-yet"))?.body.split("\n").at(-1)).toBe("- step line 40");
  });
});

describe("drawn only in part", () => {
  test.each([
    "2.1.340-36x23-question-multiple-choice-question-first",
    "2.1.356-36x23-question-multiple-choice-question-first",
    "2.1.356-36x23-plan-40-steps-question-first",
    "2.1.356-36x23-ask-plan",
    "2.1.356-36x23-ask-plan-pgdn",
    "2.1.356-36x23-ask-plan-end",
    "2.1.356-36x23-ask-plan-typed",
  ])("%s is not read, and says so", (name) => {
    expect(names).toContain(`${name}.txt`);
    expect(read(screen(name))).toBeUndefined();
    expect(drawnInPart("claude-code", screen(name))).toBe(true);
    expect(cutShort("claude-code", screen(name))).toBe(false);
  });
});

const ONE = "2.1.356-200x120-question-single-choice-no-phone-yet";
const BOXES = "2.1.356-200x120-ask-boxes-submit";

test.each([
  ["an unknown last line", ONE, "esc to cancel", "esc to leave"],
  ["one more key on it", ONE, "enter to select ·", "enter to select · tab to allow ·"],
  ["a line that is none of the dialog's", ONE, "    2. SQLite", "  Something new\n    2. SQLite"],
  ["no row for own words", ONE, "    3. Type something else\n", ""],
  ["a row of another number", ONE, "    2. SQLite", "    4. SQLite"],
  ["no title", ONE, "  Ask · Database", "  Database"],
  ["boxes without their Submit", BOXES, "  ❯    Submit\n", ""],
])("with %s nothing is read", (_, name, from, to) => {
  const drawn = screen(name);
  expect(read(drawn)).toBeDefined();
  expect(drawn).toContain(from);
  expect(read(drawn.replace(from, to))).toBeUndefined();
});

test("cut off at any line, each reads whole or not at all", () => {
  for (const name of names.filter((each) => /-ask-|-question-|-plan-/.test(each))) {
    const lines = readFileSync(`${RECORDED}/${name}`, "utf8").split("\n");
    const whole = read(lines.join("\n"))?.block;
    for (let from = 1; from < lines.length; from += 1) {
      const cut = read(lines.slice(from).join("\n"))?.block;
      expect(cut === undefined || cut === whole ? "whole or none" : `${name} from ${from}`).toBe("whole or none");
    }
  }
});

const pause = async () => undefined;

describe("answering boxes that have no review", () => {
  const status = { app: "claude-code", kind: "question", state: "blocked" };
  const asking = terminalAt("t3", status);
  const reply = { kind: "checked", options: ["1"] } as const;
  const start = screen(BOXES).replace("[✔] Lint", "[ ] Lint").replace("  ❯    Submit", "       Submit");
  const shows = (text: string) =>
    new (class extends MemoryApprovalCore {
      override async keys(address: string, keys: readonly string[]): Promise<void> {
        await super.keys(address, keys);
        if (keys.includes("right")) this.show(asking, text);
      }
    })(asking, start);

  test("Enter goes out only once the screen shows them as chosen, with the cursor on Submit", async () => {
    const core = shows(screen(BOXES));
    const mark = await readApproval(core, "t3");
    if (mark === undefined) throw new Error("not read");
    expect(await answerApproval(core, mark, reply, { by: "phone", client: "c" }, 1, { pause })).toEqual({
      kind: "sent",
    });
    expect(core.pressed.map(({ keys }) => keys)).toEqual([["1", "right"], ["enter"]]);
  });

  test.each([
    ["a box missed its key", screen(BOXES).replace("[✔] Lint", "[ ] Lint")],
    ["another box is checked", screen(BOXES).replace("[ ] Types", "[✔] Types")],
    ["the cursor is not on Submit", screen(BOXES).replace("  ❯    Submit", "       Submit")],
    ["the row for own words is checked", screen(BOXES).replace("[ ] Type something else", "[✔] Type something else")],
    ["own words are typed", screen(BOXES).replace("[ ] Type something else", "[✔]  my own words")],
    ["another question stands there", screen(BOXES).replace("Which checks", "Which files")],
  ])("%s: no Enter", async (_, text) => {
    const core = shows(text);
    const mark = await readApproval(core, "t3");
    if (mark === undefined) throw new Error("not read");
    expect((await answerApproval(core, mark, reply, { by: "phone", client: "c" }, 1, { pause })).kind).toBe("unknown");
    expect(core.pressed.map(({ keys }) => keys)).toEqual([["1", "right"]]);
  });
});
