import { describe, expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import { answerMessage, openQuestions, type Answer } from "../src/question-records.ts";
import answered from "./fixtures/answered-questions.json" with { type: "json" };

const QUESTION = {
  id: "q1",
  question: "Retire this lane's goal?",
  header: "Lane handoff",
  multiSelect: false,
  options: [{ label: "Retire it" }, { label: "Keep this lane" }],
};

const records = (...entries: readonly object[]): string =>
  entries.map((entry) => JSON.stringify(entry)).join("\n");

const asked = (
  id: string,
  tool = "ask_user_question",
  args: object = { questions: [QUESTION] },
) => [
  {
    type: "message",
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id, name: tool, arguments: args }],
    },
  },
  {
    type: "message",
    timestamp: "2026-11-27T07:09:01.000Z",
    message: {
      role: "toolResult",
      toolCallId: id,
      toolName: tool,
      details: { accepted: true, requestId: id, status: "pending" },
    },
  },
];

describe("open questions in a session record", () => {
  test("an answer message, user or delivered, closes only the request it names", () => {
    const read = openQuestions(
      records(
        { type: "session", id: "s1", cwd: "/w" },
        ...asked("a"),
        ...asked("b", "request_user_input"),
        ...asked("c"),
        { type: "message", message: { role: "user", content: "[Answer to question a]\nok" } },
        {
          type: "custom_message",
          customType: "session_control_delivery",
          content: "[Answer to question c]\nok",
        },
      ),
    );

    expect(read).toMatchObject({ thread: "s1", cwd: "/w" });
    expect(read.open.map((each) => [each.requestId, each.tool])).toEqual([
      ["b", "request_user_input"],
    ]);
    expect(read.open[0]?.questions).toEqual([{ ...QUESTION, id: "q1" }]);
  });

  test("a line that is not JSON is skipped, not fatal", () => {
    expect(openQuestions(`{"type":"session","id":"s1"}\n{oops\n`).open).toEqual([]);
  });
});

describe("the answer message", () => {
  // Real later answers the engine wrote into session records (question text trimmed): the message
  // must be those blocks, joined as a delivered message joins them, byte for byte.
  test.each(answered)("$shape is what the engine wrote", (each) => {
    const read = openQuestions(records(...asked(each.requestId, each.tool, each.arguments)));
    const given: Answer = each.answer;

    expect(answerMessage(each.requestId, read.open[0]?.questions ?? [], given, each.comment)).toBe(
      each.content.map((block) => block.text).join("\n"),
    );
  });

  test("an offered label with a comment puts the comment first, as the engine does", () => {
    expect(answerMessage("r1", [QUESTION], "Retire it", "Done.")).toBe(
      [
        "[Answer to question r1]",
        "The user responded: (see [The user's comment for question r1] below)",
        "Lane handoff: Retire it",
        "[The user's comment for question r1]",
        "Done.",
      ].join("\n"),
    );
  });

  test("a typed answer is referred to by its label and follows it", () => {
    expect(answerMessage("r1", [QUESTION], "later")).toBe(
      [
        "[Answer to question r1]",
        "Lane handoff: (see [The user's answer to Lane handoff for question r1] below)",
        "[The user's answer to Lane handoff for question r1]",
        "later",
      ].join("\n"),
    );
  });

  test.each([
    ["a label that was not offered", ["Maybe"]],
    ["two labels for a one-choice question", ["Retire it", "Keep this lane"]],
    ["nothing at all", ""],
  ])("%s is refused as usage", (_why, answer) => {
    const refused = (() => {
      try {
        answerMessage("r1", [QUESTION], answer);
        return "accepted";
      } catch (error) {
        return error instanceof DoritermError ? error.kind : String(error);
      }
    })();
    expect(refused).toBe("usage");
  });
});
