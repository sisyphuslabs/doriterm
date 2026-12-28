import { describe, expect, test } from "bun:test";
import { answerApproval } from "./approval-answer.ts";
import { DIALOG_HISTORY_LINES, readApproval } from "./approval-live.ts";
import { readScreenPrompt } from "./approval-screen.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import * as recorded from "./testing/approval-screens.ts";
import { CLAUDE_BLOCKED, terminalAt } from "./testing/approval-terminal.ts";
import { longPermission, onScreen, steps } from "./testing/long-prompt.ts";
import * as prompts from "./testing/prompt-screens.ts";

const asking = terminalAt("t3", CLAUDE_BLOCKED, { turn: 2, statusMs: 2000 });
const SAID = "❯ Create the probe files.";
const who = { by: "phone", client: "c1" };

function core(lines: readonly string[], rows = 23): MemoryApprovalCore {
  const { screen, above } = onScreen(lines, rows);
  const made = new MemoryApprovalCore(asking, screen);
  made.show(asking, screen, above);
  return made;
}
const command = async (on: MemoryApprovalCore) => (await readApproval(on, "t3"))?.prompt.command.split("\n");

describe("a question taller than the screen", () => {
  test("is read whole, with its choices, and answered by the key of its row", async () => {
    const on = core([SAID, "", ...longPermission(steps(30))]);
    const mark = await readApproval(on, "t3");
    expect(mark?.prompt.command.split("\n")).toEqual(steps(30));
    expect(mark?.prompt.options.map((option) => option.label)).toEqual([
      "Yes",
      "Yes, and don't ask again for bash",
      "No",
    ]);
    if (mark === undefined) return;
    expect(await answerApproval(on, mark, { kind: "option", option: "1" }, who, 1)).toEqual({ kind: "sent" });
    expect(on.pressed).toEqual([{ address: "t3", keys: ["1"] }]);
  });

  test("longer than what is read above the screen: not read at all, never in part", async () => {
    const fits = DIALOG_HISTORY_LINES + 23 - longPermission([]).length;
    expect(await command(core(longPermission(steps(fits))))).toHaveLength(fits);
    expect(await command(core(longPermission(steps(fits + 1))))).toBeUndefined();
  });

  test("whose screen moves on while it is read is not read", async () => {
    const lines = longPermission(steps(30));
    const { screen, above } = onScreen(lines);
    const on = new (class extends MemoryApprovalCore {
      override async screen(address: string, history = 0): Promise<string> {
        const text = await super.screen(address, history);
        if (history === 0) this.show(asking, `${screen}\n● Allowed`, above);
        return text;
      }
    })(asking, screen);
    on.show(asking, screen, above);
    expect(await readApproval(on, "t3")).toBeUndefined();
  });

  test("cut off at any line of any recorded dialog, it reads whole or not at all", () => {
    const screens = Object.values({ ...recorded, ...prompts }).filter((each) => typeof each === "string");
    let read = 0;
    for (const screen of screens)
      for (const app of ["claude-code", "codex"]) {
        const whole = readScreenPrompt(app, screen);
        if (whole === undefined) continue;
        read += 1;
        const lines = screen.split("\n");
        for (let from = 1; from < lines.length; from += 1) {
          const cut = readScreenPrompt(app, lines.slice(from).join("\n"));
          if (cut !== undefined) expect([from, cut.block]).toEqual([from, whole.block]);
        }
      }
    expect(read).toBeGreaterThan(20);
  });
});

describe("only the question that stands on the screen now is read", () => {
  const answered = [SAID, "", ...longPermission(steps(30)), "● Bash(echo step 1)", "  ⎿  step 1", ""];

  test("one of the same command further up, already answered, never stands for it", async () => {
    // What is asked now shows rows to choose from and has no beginning that can be read.
    const now = [" Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"];
    expect(
      await command(core([...answered, SAID, "", ...steps(30).map((line) => ` ${line}`), ...now])),
    ).toBeUndefined();
    // Nor when the old one stands on the screen and nothing is asked below it that reads as a question.
    expect(await command(core([...answered, " Continue?", "   1. Go on"]))).toBeUndefined();
    expect(await command(core(answered))).toBeUndefined();
  });

  test("two right after each other: the second, with its own command only", async () => {
    const first = longPermission(steps(30));
    expect(await command(core([SAID, "", ...first, ...longPermission(steps(28, "second"))]))).toEqual(
      steps(28, "second"),
    );
    expect(await command(core([SAID, "", ...first, ...first]))).toEqual(steps(30));
  });

  test("a mark of the first is not answered on the second", async () => {
    const on = core(longPermission(steps(30)));
    const mark = await readApproval(on, "t3");
    if (mark === undefined) throw new Error("the first question was not read");
    const { screen, above } = onScreen([...longPermission(steps(30)), ...longPermission(steps(30, "second"))]);
    on.show(asking, screen, above);
    expect(await answerApproval(on, mark, { kind: "option", option: "1" }, who, 1)).toEqual({ kind: "stale" });
    expect(on.pressed).toEqual([]);
  });
});
