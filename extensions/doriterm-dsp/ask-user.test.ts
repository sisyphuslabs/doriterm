import { describe, expect, test } from "bun:test";
import {
  askUserAnswerText,
  askUserQuestionNode,
  askUserQuestions,
  askUserRequestId,
  askUserWidgetKeys,
} from "./ask-user.ts";

describe("askUserRequestId", () => {
  test("reads requestId, then id, else empty", () => {
    expect(askUserRequestId({ requestId: "ask-1" })).toBe("ask-1");
    expect(askUserRequestId({ id: "ask-2" })).toBe("ask-2");
    expect(askUserRequestId({})).toBe("");
  });
});

describe("askUserQuestions", () => {
  test("reads the questions array when it has entries", () => {
    const request = { questions: [{ id: "q1", header: "Database" }] };
    expect(askUserQuestions(request)).toEqual([{ id: "q1", header: "Database" }]);
  });

  test("falls back to the request itself as one question when it carries question or header fields directly", () => {
    const request = { header: "Database", question: "Which DB?" };
    expect(askUserQuestions(request)).toEqual([request]);
  });

  test("an empty or missing questions field with no direct question/header gives no questions", () => {
    expect(askUserQuestions({})).toEqual([]);
    expect(askUserQuestions({ questions: [] })).toEqual([]);
  });
});

describe("askUserQuestionNode", () => {
  test("maps header, question text and options into the DSP questions kind's own shape", () => {
    const node = askUserQuestionNode("main/ask0", {
      questions: [
        {
          id: "q1",
          header: "Database",
          question: "Which DB?",
          options: [{ label: "Postgres", description: "Relational" }, { label: "SQLite" }],
          multiSelect: false,
        },
      ],
    });
    expect(node.id).toBe("main/ask0");
    expect(node.k).toBe("questions");
    expect(node.p?.["items"]).toEqual([
      {
        id: "q1",
        prompt: "Database — Which DB?",
        choices: [
          { value: "Postgres", label: "Postgres", detail: "Relational" },
          { value: "SQLite", label: "SQLite", detail: undefined },
        ],
        multi: false,
      },
    ]);
  });

  test("a question with no id falls back to a positional id", () => {
    const node = askUserQuestionNode("main/ask1", { questions: [{ header: "Only one" }] });
    expect((node.p?.["items"] as { id: string }[])[0]?.id).toBe("q0");
  });
});

describe("askUserWidgetKeys", () => {
  const pick = (id: string, values: string[], multi = false) => ({
    id,
    multi,
    choices: values.map((value) => ({ value, label: value })),
  });

  test("a lone single-select question is answered by its choice number alone", () => {
    expect(askUserWidgetKeys([pick("q0", ["A", "B"])], { q0: "B" })).toEqual(["2"]);
  });

  test("has no keys for several questions, a multi-select, a typed or unanswered question, or a tenth choice", () => {
    expect(askUserWidgetKeys([pick("q0", ["A", "B"]), pick("q1", ["C", "D"])], { q0: "B", q1: "D" })).toBeUndefined();
    expect(askUserWidgetKeys([pick("q0", ["A", "B"], true)], { q0: ["A"] })).toBeUndefined();
    expect(askUserWidgetKeys([pick("q0", ["A", "B"])], { q0: "my own" })).toBeUndefined();
    expect(askUserWidgetKeys([pick("q0", ["A", "B"])], {})).toBeUndefined();
    const ten = Array.from({ length: 10 }, (_, index) => `c${index}`);
    expect(askUserWidgetKeys([pick("q0", ten)], { q0: "c9" })).toBeUndefined();
    expect(askUserWidgetKeys([], {})).toBeUndefined();
  });
});

describe("askUserAnswerText", () => {
  test("a plain string answer stays as it is", () => {
    expect(askUserAnswerText("Postgres")).toBe("Postgres");
  });

  test("a multi-select answer joins its picks", () => {
    expect(askUserAnswerText(["Postgres", "SQLite"])).toBe("Postgres, SQLite");
  });

  test("a submit answers map joins every question's picks across questions", () => {
    expect(askUserAnswerText({ q1: "Postgres", q2: ["Daily", "Weekly"] })).toBe("Postgres, Daily, Weekly");
  });

  test("nothing picked gives an empty string", () => {
    expect(askUserAnswerText(undefined)).toBe("");
    expect(askUserAnswerText({})).toBe("");
  });
});
