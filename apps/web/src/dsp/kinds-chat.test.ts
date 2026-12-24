import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { DspNode } from "./document.ts";
import { SurfaceProvider } from "./interaction.tsx";
import {
  actionIcon,
  actionParts,
  allRequiredAnswered,
  answerGiven,
  answeredCount,
  answerSummary,
  answerValues,
  clampStep,
  isChoicePicked,
  mergeAnswer,
  Message,
  messageCopyText,
  messageGridCell,
  messageSide,
  messageVariant,
  movedStep,
  parseActions,
  parseAnswers,
  parseQuestions,
  parseReactions,
  pickChoice,
  questionHint,
  reactionCount,
  submitAnswers,
  toggleChoice,
  type Answer,
  type Answers,
  type MessageReaction,
  type Question,
} from "./kinds-chat.tsx";

const reaction = (overrides: Partial<MessageReaction> = {}): MessageReaction => ({
  text: "👍",
  count: 0,
  on: false,
  ...overrides,
});

const question = (overrides: Partial<Question> = {}): Question => ({
  id: "q",
  prompt: "Pick one",
  description: undefined,
  choices: [],
  multi: false,
  other: false,
  required: false,
  ...overrides,
});

const node = (id: string, p: Record<string, unknown>, c: readonly DspNode[] = []): DspNode => ({
  id,
  k: "text",
  p,
  c,
});

describe("message helpers", () => {
  test("variant and side normalize unknown values", () => {
    expect(messageVariant(undefined)).toBe("auto");
    expect(messageVariant("auto")).toBe("auto");
    expect(messageVariant("bubble")).toBe("bubble");
    expect(messageVariant("flat")).toBe("flat");
    expect(messageVariant("other")).toBe("auto");
    expect(messageSide(undefined)).toBe("start");
    expect(messageSide("start")).toBe("start");
    expect(messageSide("end")).toBe("end");
    expect(messageSide("sideways")).toBe("start");
  });

  test("parseReactions skips missing text and normalizes count and on", () => {
    expect(parseReactions(undefined)).toEqual([]);
    expect(
      parseReactions([
        { text: "👍", count: 2.9, on: true },
        { text: "🎉" },
        { text: "", count: 4 },
        { count: 4 },
        "👍",
        { text: "🔥", count: -3, on: "yes" },
      ]),
    ).toEqual([
      { text: "👍", count: 2, on: true },
      { text: "🎉", count: 0, on: false },
      { text: "🔥", count: 0, on: false },
    ]);
  });

  test("reactionCount counts the local user in or out without going below zero", () => {
    expect(reactionCount(reaction({ count: 0, on: false }), false)).toBe(0);
    expect(reactionCount(reaction({ count: 0, on: false }), true)).toBe(1);
    expect(reactionCount(reaction({ count: 2, on: false }), true)).toBe(3);
    expect(reactionCount(reaction({ count: 3, on: true }), true)).toBe(3);
    expect(reactionCount(reaction({ count: 3, on: true }), false)).toBe(2);
    expect(reactionCount(reaction({ count: 0, on: true }), false)).toBe(0);
  });

  test("actionIcon and actionParts derive defaults", () => {
    expect(actionIcon("copy")).toBe("copy");
    expect(actionIcon("retry")).toBe("refresh");
    expect(actionIcon("regenerate")).toBe("refresh");
    expect(actionIcon("refresh")).toBe("refresh");
    expect(actionIcon("edit")).toBe("edit");
    expect(actionIcon("share")).toBe("share");
    expect(actionIcon("rewind")).toBe("rewind");
    expect(actionIcon("retry=all")).toBe("refresh");
    expect(actionIcon("custom")).toBe("more");
    expect(actionParts("retry")).toEqual({ act: "retry", value: undefined });
    expect(actionParts("deploy=prod=2")).toEqual({ act: "deploy", value: "prod=2" });
  });

  test("parseActions skips missing acts and fills icon and title defaults", () => {
    expect(parseActions(undefined)).toEqual([]);
    expect(
      parseActions([
        { act: "copy" },
        { act: "retry", icon: "refresh", title: "Run again" },
        { act: "" },
        { icon: "copy" },
        null,
        { act: "deploy=prod" },
      ]),
    ).toEqual([
      { act: "copy", icon: "copy", title: "Copy" },
      { act: "retry", icon: "refresh", title: "Run again" },
      { act: "deploy=prod", icon: "more", title: "Deploy=prod" },
    ]);
  });

  test("messageCopyText reads node text, falling back to children joined by newlines", () => {
    const markdown = node("md", { text: "# Hi\n\nBody" });
    const wrapper = node("col", {}, [markdown, node("text", { text: "tail" })]);
    expect(messageCopyText([wrapper])).toBe("# Hi\n\nBody\ntail");
    expect(messageCopyText([node("col", {}, [node("text", { text: "a" }), node("text", { text: "b" })])])).toBe("a\nb");
    expect(messageCopyText([])).toBe("");
  });

  test("messageGridCell returns static Tailwind grid placement classes", () => {
    expect(messageGridCell(true, 1, 1)).toBe("col-start-1 row-start-1");
    expect(messageGridCell(true, 2, 1)).toBe("col-start-2 row-start-1");
    expect(messageGridCell(true, 2, 2)).toBe("col-start-2 row-start-2");
    expect(messageGridCell(true, 2, 3)).toBe("col-start-2 row-start-3");
    expect(messageGridCell(true, 2, 4)).toBe("col-start-2 row-start-4");
    expect(messageGridCell(false, 2, 2)).toBe("");
  });
});

describe("questions parsing and steps", () => {
  test("parseQuestions skips entries without an id and normalizes choices and flags", () => {
    expect(parseQuestions(undefined)).toEqual([]);
    expect(
      parseQuestions([
        { prompt: "no id" },
        { id: "" },
        {
          id: "dir",
          prompt: "Direction",
          description: "Pick one",
          required: true,
          multi: true,
          other: { placeholder: "Else…" },
          choices: ["deleg", { value: "ask", label: "Question prompts", detail: "Wait for input" }, { value: "" }, 7],
        },
        { id: "bare", other: true, choices: [{ value: "x" }] },
        { id: "off", other: false },
      ]),
    ).toEqual([
      {
        id: "dir",
        prompt: "Direction",
        description: "Pick one",
        choices: [
          { value: "deleg", label: "deleg", detail: undefined },
          { value: "ask", label: "Question prompts", detail: "Wait for input" },
        ],
        multi: true,
        other: true,
        required: true,
      },
      {
        id: "bare",
        prompt: "",
        description: undefined,
        choices: [{ value: "x", label: "x", detail: undefined }],
        multi: false,
        other: true,
        required: false,
      },
      {
        id: "off",
        prompt: "",
        description: undefined,
        choices: [],
        multi: false,
        other: false,
        required: false,
      },
    ]);
  });

  test("parseAnswers keeps strings and string arrays only", () => {
    expect(parseAnswers(undefined)).toEqual({});
    expect(parseAnswers("nope")).toEqual({});
    expect(
      parseAnswers({
        dir: "deleg",
        picks: ["a", 2, "b"],
        count: 3,
        empty: [],
      }),
    ).toEqual({ dir: "deleg", picks: ["a", "b"], empty: [] });
  });

  test("clampStep keeps a step within the items", () => {
    expect(clampStep(undefined, 4)).toBe(0);
    expect(clampStep(2, 4)).toBe(2);
    expect(clampStep(9, 4)).toBe(3);
    expect(clampStep(-2, 4)).toBe(0);
    expect(clampStep(2.9, 4)).toBe(2);
    expect(clampStep(Number.NaN, 4)).toBe(0);
    expect(clampStep("2", 4)).toBe(0);
    expect(clampStep(3, 0)).toBe(0);
  });

  test("movedStep advances and retreats, clamping at both ends", () => {
    expect(movedStep(0, "next", 3)).toBe(1);
    expect(movedStep(2, "next", 3)).toBe(2);
    expect(movedStep(2, "skip", 3)).toBe(2);
    expect(movedStep(1, "skip", 3)).toBe(2);
    expect(movedStep(1, "back", 3)).toBe(0);
    expect(movedStep(0, "back", 3)).toBe(0);
    expect(movedStep(0, "next", 0)).toBe(0);
  });
});

describe("questions answers", () => {
  const multi = question({
    id: "scope",
    multi: true,
    choices: [
      { value: "api", label: "API", detail: undefined },
      { value: "book", label: "Book", detail: undefined },
      { value: "lua", label: "Lua builders", detail: undefined },
    ],
  });
  const single = question({
    id: "dir",
    choices: [
      { value: "deleg", label: "Delegation", detail: undefined },
      { value: "ask", label: "Question prompts", detail: undefined },
    ],
  });

  test("answerValues filters empty and non-string entries", () => {
    expect(answerValues(undefined)).toEqual([]);
    expect(answerValues("")).toEqual([]);
    expect(answerValues("deleg")).toEqual(["deleg"]);
    expect(answerValues(["a", "", "b"])).toEqual(["a", "b"]);
    expect(answerValues([])).toEqual([]);
  });

  test("answerGiven and isChoicePicked inspect strings and arrays", () => {
    expect(answerGiven(undefined)).toBe(false);
    expect(answerGiven("")).toBe(false);
    expect(answerGiven([])).toBe(false);
    expect(answerGiven("deleg")).toBe(true);
    expect(answerGiven(["a"])).toBe(true);
    expect(isChoicePicked("deleg", "deleg")).toBe(true);
    expect(isChoicePicked("ask", "deleg")).toBe(false);
    expect(isChoicePicked(["api", "lua"], "lua")).toBe(true);
    expect(isChoicePicked(["api"], "lua")).toBe(false);
    expect(isChoicePicked(undefined, "api")).toBe(false);
  });

  test("toggleChoice and pickChoice merge single and multi picks", () => {
    expect(toggleChoice([], "api")).toEqual(["api"]);
    expect(toggleChoice(["api"], "book")).toEqual(["api", "book"]);
    expect(toggleChoice(["api", "book"], "api")).toEqual(["book"]);
    expect(pickChoice(single, "deleg", "ask")).toBe("ask");
    expect(pickChoice(multi, ["api"], "lua")).toEqual(["api", "lua"]);
    expect(pickChoice(multi, ["api", "lua"], "api")).toEqual(["lua"]);
    expect(pickChoice(multi, "api", "book")).toEqual(["api", "book"]);
    expect(pickChoice(multi, undefined, "api")).toEqual(["api"]);
  });

  test("mergeAnswer overrides one answer without mutating the rest", () => {
    const before: Answers = { dir: "deleg", scope: ["api"] };
    const next = mergeAnswer(before, "scope", ["api", "lua"]);
    expect(next).toEqual({ dir: "deleg", scope: ["api", "lua"] });
    expect(before).toEqual({ dir: "deleg", scope: ["api"] });
    const picked = next["scope"];
    expect(Array.isArray(picked)).toBe(true);
    expect(mergeAnswer(before, "extra", "text")).toEqual({ dir: "deleg", scope: ["api"], extra: "text" });
  });

  test("answerSummary shows labels for choices and raw text otherwise", () => {
    expect(answerSummary(single, "deleg")).toBe("Delegation");
    expect(answerSummary(single, "custom text")).toBe("custom text");
    expect(answerSummary(multi, ["api", "custom", "lua"])).toBe("API, custom, Lua builders");
    expect(answerSummary(multi, undefined)).toBe("");
  });

  test("answeredCount and allRequiredAnswered check required questions", () => {
    const optional = question({ id: "note" });
    const required = question({ id: "dir", required: true });
    const alsoRequired = question({ id: "scope", required: true, multi: true });
    const items = [optional, required, alsoRequired];
    expect(answeredCount(items, {})).toBe(0);
    expect(answeredCount(items, { dir: "deleg", scope: [] })).toBe(1);
    expect(answeredCount(items, { note: "hi", dir: "deleg", scope: ["api"] })).toBe(3);
    expect(allRequiredAnswered(items, {})).toBe(false);
    expect(allRequiredAnswered(items, { dir: "deleg" })).toBe(false);
    expect(allRequiredAnswered(items, { dir: "deleg", scope: [] })).toBe(false);
    expect(allRequiredAnswered(items, { dir: "deleg", scope: ["api"] })).toBe(true);
    expect(allRequiredAnswered([optional], {})).toBe(true);
  });

  test("submitAnswers copies answers into a plain object", () => {
    const source: Answers = { dir: "deleg", scope: ["api"] };
    const plain = submitAnswers(source);
    expect(plain).toEqual({ dir: "deleg", scope: ["api"] });
    expect(plain).not.toBe(source);
    const list = plain["scope"];
    expect(Array.isArray(list)).toBe(true);
    if (Array.isArray(list)) list.push("lua");
    expect(source["scope"]).toEqual(["api"]);
  });
});

describe("questionHint", () => {
  const multi = question({
    multi: true,
    other: true,
    required: false,
    choices: [
      { value: "a", label: "a", detail: undefined },
      { value: "b", label: "b", detail: undefined },
      { value: "c", label: "c", detail: undefined },
    ],
  });

  test("custom hint wins and an empty string hides it", () => {
    expect(questionHint(multi, "Pick a few")).toBe("Pick a few");
    expect(questionHint(multi, "")).toBeUndefined();
  });

  test("derived hint names the picks, the Other field and skipping", () => {
    expect(questionHint(multi, undefined)).toBe("1–3 picks · or type an answer · skip to leave it");
    expect(questionHint(question({ choices: multi.choices, required: true, multi: true }), undefined)).toBe(
      "1–3 picks",
    );
    expect(questionHint(question({ other: true, required: true }), undefined)).toBe("type an answer");
    expect(questionHint(question({ other: true }), undefined)).toBe("type an answer · skip to leave it");
    expect(questionHint(question(), undefined)).toBe("skip to leave it");
    const ten = Array.from({ length: 12 }, (_, index) => ({
      value: String(index),
      label: String(index),
      detail: undefined,
    }));
    expect(questionHint(question({ choices: ten, multi: true, required: true }), undefined)).toBe("1–9 picks");
  });
});

describe("answer type smoke", () => {
  test("Answer accepts string and readonly string arrays", () => {
    const values: readonly Answer[] = ["text", ["a", "b"]];
    expect(values).toEqual(["text", ["a", "b"]]);
  });
});

const reactionMessage = (id: string): DspNode =>
  node(id, { key: "msg-1", reactions: [{ text: "♥", count: 2, on: false }] });

const reactionSurface = (id: string, events: Record<string, unknown>[]) => {
  const child = reactionMessage(id);
  return createElement(SurfaceProvider, {
    root: node(`${id}-root`, {}, [child]),
    blobs: new Map(),
    send: (event: Record<string, unknown>) => {
      events.push(event);
    },
    children: createElement(Message, { node: child, renderChild: () => null }),
  });
};

describe("message reactions", () => {
  beforeAll(() => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterAll(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });

  test("a flip stays in its own surface", async () => {
    const first: Record<string, unknown>[] = [];
    const second: Record<string, unknown>[] = [];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(createElement("div", null, reactionSurface("m1", first), reactionSurface("m2", second))),
      );
      const chips = () => Array.from(host.querySelectorAll<HTMLElement>(".sf-msg-react"));
      expect(chips()).toHaveLength(2);
      await act(async () => {
        chips()[0]?.click();
      });
      await act(async () =>
        root.render(createElement("div", null, reactionSurface("m1", first), reactionSurface("m2", second))),
      );
      expect(chips().map((chip) => chip.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
      expect(chips().map((chip) => chip.getAttribute("aria-label"))).toEqual(["♥ 3", "♥ 2"]);
      expect(first).toEqual([{ ev: "change", id: "m1", value: "♥", on: true }]);
      expect(second).toEqual([]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  test("the program's on wins whenever it changes", async () => {
    const events: Record<string, unknown>[] = [];
    const element = (author: string, on: boolean, count: number) => {
      const child = node("m1", {
        key: "msg-1",
        author,
        reactions: [{ text: "♥", count, on }],
      });
      return createElement(SurfaceProvider, {
        root: node("root", {}, [child]),
        blobs: new Map(),
        send: (event: Record<string, unknown>) => {
          events.push(event);
        },
        children: createElement(Message, { node: child, renderChild: () => null }),
      });
    };
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => root.render(element("Sarah", false, 2)));
      const chip = () => host.querySelector<HTMLElement>(".sf-msg-react");
      expect(chip()?.getAttribute("aria-pressed")).toBe("false");
      await act(async () => {
        chip()?.click();
      });
      expect(chip()?.getAttribute("aria-pressed")).toBe("true");
      expect(chip()?.getAttribute("aria-label")).toBe("♥ 3");
      await act(async () => root.render(element("Sarah K.", false, 2)));
      expect(chip()?.getAttribute("aria-pressed")).toBe("true");
      expect(chip()?.getAttribute("aria-label")).toBe("♥ 3");
      await act(async () => root.render(element("Sarah K.", true, 3)));
      expect(chip()?.getAttribute("aria-pressed")).toBe("true");
      await act(async () => root.render(element("Sarah K.", false, 2)));
      expect(chip()?.getAttribute("aria-pressed")).toBe("false");
      expect(chip()?.getAttribute("aria-label")).toBe("♥ 2");
      expect(events).toEqual([{ ev: "change", id: "m1", value: "♥", on: true }]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  test("grid messages apply static col-start and row-start placement classes", async () => {
    const child = node("m1", { variant: "flat", author: "A", time: "10:00", reactions: [{ text: "👍", count: 1 }] }, [
      node("body-1", { text: "hello" }),
    ]);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          createElement(SurfaceProvider, {
            root: node("root", {}, [child]),
            blobs: new Map(),
            send: () => undefined,
            children: createElement(Message, { node: child, renderChild: () => null }),
          }),
        ),
      );
      expect(host.querySelector(".sf-msg-av")?.className).toContain("col-start-1");
      expect(host.querySelector(".sf-msg-av")?.className).toContain("row-start-1");
      expect(host.querySelector(".sf-msg-head")?.className).toContain("col-start-2");
      expect(host.querySelector(".sf-msg-head")?.className).toContain("row-start-1");
      expect(host.querySelector(".sf-msg-body")?.className).toContain("col-start-2");
      expect(host.querySelector(".sf-msg-body")?.className).toContain("row-start-2");
      expect(host.querySelector(".sf-msg-reacts")?.className).toContain("col-start-2");
      expect(host.querySelector(".sf-msg-reacts")?.className).toContain("row-start-3");
      expect(host.querySelector(".sf-msg-foot")?.className).toContain("col-start-2");
      expect(host.querySelector(".sf-msg-foot")?.className).toContain("row-start-4");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
