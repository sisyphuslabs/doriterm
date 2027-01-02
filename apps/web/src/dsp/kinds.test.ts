import { describe, expect, test } from "bun:test";
import type { DspNode } from "./document.ts";
import { buttonTooltip } from "./controls/button.tsx";
import { groupTurnChildren, spaceTurnSections } from "./turn/turn-sections.ts";
import { isGfmTableHead, isTableSeparatorRow, tableColumnAlign, tableRowCells } from "./content/markdown-table.tsx";
import { readableArgs } from "./content/code.tsx";

const node = (id: string, chatPart?: string): DspNode => ({
  id,
  k: chatPart === undefined ? "tool" : "col",
  p: chatPart === undefined ? {} : { chatPart },
  c: [],
});

describe("groupTurnChildren", () => {
  test("keeps every message in place and groups a run of tool calls between messages into one aside", () => {
    const prompt = node("u", "prompt");
    const tool1 = node("t1");
    const tool2 = node("t2");
    const reply = node("a", "reply");
    expect(groupTurnChildren([prompt, tool1, tool2, reply])).toEqual([
      { kind: "message", node: prompt },
      { kind: "aside", nodes: [tool1, tool2] },
      { kind: "message", node: reply },
    ]);
  });

  test("groups a trailing run of tool calls that follows the last reply", () => {
    const reply = node("a", "reply");
    const tool = node("t");
    expect(groupTurnChildren([reply, tool])).toEqual([
      { kind: "message", node: reply },
      { kind: "aside", nodes: [tool] },
    ]);
  });

  test("has no aside at all when every child is a message", () => {
    const prompt = node("u", "prompt");
    const reply = node("a", "reply");
    expect(groupTurnChildren([prompt, reply])).toEqual([
      { kind: "message", node: prompt },
      { kind: "message", node: reply },
    ]);
  });

  test("an ask-user question card between tool calls stays visible, splitting the run into two asides", () => {
    const tool1 = node("t1");
    const question: DspNode = { id: "q", k: "questions", p: {}, c: [] };
    const tool2 = node("t2");
    expect(groupTurnChildren([tool1, question, tool2])).toEqual([
      { kind: "aside", nodes: [tool1] },
      { kind: "message", node: question },
      { kind: "aside", nodes: [tool2] },
    ]);
  });
});

const replyNode = (id: string, text: string, thinks: boolean): DspNode => ({
  ...node(id, "reply"),
  c: [...(thinks ? [node(`${id}/th`, "thought")] : []), { id: `${id}/t`, k: "md", p: { text }, c: [] }],
});

const spacing = (children: readonly DspNode[]): readonly (readonly [string | undefined, boolean])[] =>
  spaceTurnSections(groupTurnChildren(children)).map(({ section, tight }) => [
    section.kind === "message" ? section.node.id : section.nodes[0]?.id,
    tight,
  ]);

describe("spaceTurnSections", () => {
  test("sets tool-call and thought lines tight against each other, and keeps the gap around text", () => {
    const turn = [
      node("u", "prompt"),
      replyNode("a1", "", true),
      node("t1"),
      replyNode("a2", "Done", true),
      node("t2"),
    ];
    expect(spacing(turn)).toEqual([
      ["u", false],
      ["a1", false],
      ["t1", true],
      ["a2", true],
      ["t2", false],
    ]);
  });

  test("leaves out a reply that draws nothing, so the tool calls around it stay tight", () => {
    expect(spacing([node("t1"), replyNode("a", "", false), node("t2")])).toEqual([
      ["t1", false],
      ["t2", true],
    ]);
  });
});

describe("tableRowCells", () => {
  test("splits a piped row into trimmed cells, dropping the leading and trailing pipe", () => {
    expect(tableRowCells("| a | b | c |")).toEqual(["a", "b", "c"]);
  });

  test("keeps an escaped pipe inside a cell instead of splitting on it", () => {
    expect(tableRowCells("| a\\|b | c |")).toEqual(["a|b", "c"]);
  });

  test("tolerates missing outer pipes", () => {
    expect(tableRowCells("a | b")).toEqual(["a", "b"]);
  });
});

describe("tableColumnAlign", () => {
  test("reads left, right, center and no alignment from a separator cell's colons", () => {
    expect(tableColumnAlign("---")).toBeUndefined();
    expect(tableColumnAlign(":---")).toBe("left");
    expect(tableColumnAlign("---:")).toBe("right");
    expect(tableColumnAlign(":---:")).toBe("center");
  });
});

describe("isTableSeparatorRow", () => {
  test("accepts a row of only dashes and colons, rejects ordinary text", () => {
    expect(isTableSeparatorRow("| --- | :--- | ---: | :---: |")).toBe(true);
    expect(isTableSeparatorRow("| a | b |")).toBe(false);
    expect(isTableSeparatorRow("|  |")).toBe(false);
  });
});

describe("isGfmTableHead", () => {
  test("accepts a header and separator with the same cell count", () => {
    expect(isGfmTableHead("| a | b |", "| --- | --- |")).toBe(true);
  });

  test("rejects a separator row whose cell count does not match the header, per the GFM spec", () => {
    expect(isGfmTableHead("| a | b |", "| --- |")).toBe(false);
    expect(isGfmTableHead("a | b", "---")).toBe(false);
  });

  test("rejects a non-separator second line regardless of cell count", () => {
    expect(isGfmTableHead("| a | b |", "| x | y |")).toBe(false);
  });
});

describe("buttonTooltip", () => {
  test("prefers the disabled reason, then the title, then the label with keycaps", () => {
    expect(buttonTooltip({ text: "Undo", disabled: "Nothing to undo", title: "Undo", keys: ["z"] }, ["Z"])).toBe(
      "Nothing to undo",
    );
    expect(buttonTooltip({ text: "Save", title: "Save file", keys: ["r"] }, ["R"])).toBe("Save file");
    expect(buttonTooltip({ text: "Save", keys: ["r"] }, ["R"])).toBe("Save  R");
    expect(buttonTooltip({ text: "Save", keys: ["cmd", "enter"] }, ["⌘", "⏎"])).toBe("Save  ⌘+⏎");
    expect(buttonTooltip({ text: "Save", disabled: true }, [])).toBeUndefined();
    expect(buttonTooltip({ text: "Save" }, [])).toBeUndefined();
  });
});

describe("readableArgs", () => {
  test("puts a many-line argument on its own lines and leaves the other values as JSON", () => {
    const args = { code: 'say("x");\nstop();', path: "C:\\new", edits: [{ oldText: "一\n二" }] };
    expect(readableArgs(JSON.stringify(args, null, 2)).split("\n")).toEqual([
      "{",
      '  "code": "say("x");',
      'stop();",',
      String.raw`  "path": "C:\\new",`,
      '  "edits": [',
      "    {",
      '      "oldText": "一',
      '二"',
      "    }",
      "  ]",
      "}",
    ]);
  });
});
