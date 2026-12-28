import { describe, expect, test } from "bun:test";
import type { JsonObject } from "../json.ts";
import { readAsks, withAnswer } from "./asks-doc.ts";

const asked = (fields: JsonObject = {}): JsonObject => ({
  key: "release.go",
  id: "r1",
  question: "Ship it?",
  choices: [{ label: "Ship" }, { label: "Wait", description: "Until Monday" }],
  at: 5,
  by: { kind: "agent", terminal: "t7" },
  ...fields,
});
const doc = (...asks: JsonObject[]): JsonObject => ({ v: 1, asks });
const answer = { choice: "Ship", device: "Phone", client: "c1", at: 9 };

describe("the doriterm.asks document", () => {
  test("reads open, answered and withdrawn rounds, and skips what nobody could answer", () => {
    const states = readAsks(
      doc(
        asked(),
        asked({ id: "r2", answer }),
        asked({ id: "r3", answer, withdrawn: { at: 6 } }),
        asked({ id: "r4", choices: [] }),
        asked({ id: "r5", question: 4 }),
      ),
    ).map((ask) => [ask.id, ask.state]);
    expect(states).toEqual([
      ["r1", "open"],
      ["r2", "answered"],
      ["r3", "withdrawn"],
    ]);
    expect(readAsks(null)).toEqual([]);
  });

  test("an answer that names no offered choice leaves the question open", () => {
    expect(readAsks(doc(asked({ answer: { ...answer, choice: "Delete" } })))[0]?.state).toBe("open");
  });

  test("an answer goes on its own round and keeps every other field and question", () => {
    const other = asked({ id: "r2", later: true });
    expect(withAnswer(doc(asked({ extra: 1 }), other), "r1", answer)).toEqual(doc(asked({ extra: 1, answer }), other));
  });

  test("a round that was answered, withdrawn or asked again takes no answer", () => {
    expect(withAnswer(doc(asked({ answer: { ...answer, choice: "Wait" } })), "r1", answer)).toBeNull();
    expect(withAnswer(doc(asked({ withdrawn: { at: 6 } })), "r1", answer)).toBeNull();
    expect(withAnswer(doc(asked({ id: "r2" })), "r1", answer)).toBeNull();
  });

  test("bidi, zero-width, control and separator characters are drawn, never obeyed, and the stored label is answered", () => {
    const label = "Wait\u202e\u200b\u001b[2J\u2028";
    const [ask] = readAsks(doc(asked({ question: "One\nTwo\u2066", choices: [{ label }, { label: "Ship" }] })));
    expect(ask?.question).toBe("One\nTwo\uFFFD");
    expect(ask?.choices[0]).toEqual({ label, shown: "Wait\uFFFD\uFFFD\uFFFD[2J\uFFFD" });
  });

  test("a text of any length is drawn cut, and every choice is kept", () => {
    const [ask] = readAsks(
      doc(asked({ choices: Array.from({ length: 9 }, (_, at) => ({ label: `${at}${"x".repeat(99_999)}` })) })),
    );
    expect(ask?.choices).toHaveLength(9);
    expect(ask?.choices.every((each) => each.shown.length === 2001)).toBe(true);
  });
});
