import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { Status } from "./__generated__/hc-api.ts";
import { personAsked } from "./person-asked.ts";
import { CODEX_PROMPT_SCREEN } from "./testing/approval-screens.ts";
import * as prompts from "./testing/prompt-screens.ts";

const RECORDED = `${import.meta.dir}/testing/claude-screens`;
const recorded = readdirSync(RECORDED);
const screen = (name: string) => readFileSync(`${RECORDED}/${name}`, "utf8");
const claude = (fields: Partial<Status> = {}): Status => ({
  app: "claude-code",
  state: "blocked",
  kind: "question",
  ...fields,
});
const asked = (status: Status | null, text: string) => personAsked({ status }, text);

/** Everything an agent may say of itself, true or not. */
const WORDS: readonly (Status | null)[] = [
  null,
  claude(),
  claude({ kind: "permission" }),
  { app: "claude-code", state: "idle" },
  { app: "claude-code", state: "working" },
  { app: "codex", state: "blocked", kind: "question" },
  { app: "omo", state: "blocked", kind: "question" },
  { app: "omo", state: "working" },
];

describe("a permission or a plan on the screen", () => {
  const files = recorded.filter(
    (name) => !/-question-(single|multiple)|-ask-(steps|boxes|submit|typed|own)/.test(name),
  );

  test.each(files)("%s is for a person, whatever the agent says of itself", (name) => {
    expect(WORDS.map((status) => asked(status, screen(name)))).toEqual(WORDS.map(() => true));
  });

  test("also with no cursor drawn on its rows, whole or in part", () => {
    for (const name of ["200x120-bash-1lines-no-phone-yet", "36x23-bash-30lines-question-first"]) {
      const text = screen(`2.1.356-${name}.txt`).replaceAll("❯", " ");
      expect(WORDS.map((status) => asked(status, text))).toEqual(WORDS.map(() => true));
    }
  });

  test("so is Codex's, and Claude Code's of earlier versions", () => {
    for (const text of [
      CODEX_PROMPT_SCREEN,
      prompts.CLAUDE_EDIT_SCREEN,
      prompts.CLAUDE_CREATE_SCREEN,
      prompts.CLAUDE_PLAN_SCREEN,
      prompts.CLAUDE_BASH_311_SCREEN,
    ])
      expect(WORDS.map((status) => asked(status, text))).toEqual(WORDS.map(() => true));
  });
});

const signIns = readdirSync(`${import.meta.dir}/testing/sign-in-screens`);

describe("a sign-in on the screen", () => {
  test.each(signIns)("%s is for a person, whatever the agent says of itself", (name) => {
    const text = readFileSync(`${import.meta.dir}/testing/sign-in-screens/${name}`, "utf8");
    expect(WORDS.map((status) => asked(status, text))).toEqual(WORDS.map(() => true));
    // Too small for its title, and with no cursor drawn.
    if (/claude.*(menu|code|console)/.test(name)) {
      const cut = text.slice(text.lastIndexOf("  Login\n") + 8).replaceAll("❯", " ");
      expect(WORDS.map((status) => asked(status, cut))).toEqual(WORDS.map(() => true));
    }
  });

  test("is one on any page of it, by its title", () => {
    const page = "▔".repeat(36) + "\n  Login\n\n  Creating an API key\n\n  esc to cancel";
    expect(WORDS.map((status) => asked(status, page))).toEqual(WORDS.map(() => true));
  });

  test.each([
    "Paste code here if prompted >",
    "Paste code here if prompted > abc123",
    "  Paste code here if prompted >\n\n  esc to cancel",
    "  Paste code here if prompted\n\n  >\n\n  esc to cancel",
  ])("is one while it asks for a code: %j", (text) => {
    expect(WORDS.map((status) => asked(status, text))).toEqual(WORDS.map(() => true));
  });

  test("is over once Codex shows its input line, and words about one in an answer are none", () => {
    const idle: Status = { app: "codex", state: "idle" };
    expect(asked(idle, "  Welcome to Codex, OpenAI's command-line coding agent\n\n› ")).toBe(false);
    expect(asked(idle, "• It then says: Paste code here if prompted\n\n› ")).toBe(false);
  });
});

describe("a question to choose from", () => {
  const whole = [
    ...recorded.filter((name) => /-question-single|-ask-(steps|boxes|typed)/.test(name)).map(screen),
    prompts.CLAUDE_QUESTION_SCREEN,
    prompts.CLAUDE_MULTI_SCREEN,
  ];

  test("read whole, it takes an assistant's keys", () => {
    expect(whole.length).toBeGreaterThan(8);
    for (const text of whole) expect(asked(claude(), text)).toBe(false);
  });

  test("the agent's word for something else stands against it", () => {
    for (const kind of ["permission", "auth", "leave"])
      for (const text of whole) expect(asked(claude({ kind }), text)).toBe(true);
  });

  test.each(recorded.filter((name) => name.includes("-ask-own-")))("%s: not read whole, it is for a person", (name) => {
    expect(WORDS.map((status) => asked(status, screen(name)))).toEqual(WORDS.map(() => true));
  });

  test("another agent showing it is not read by its own reader", () => {
    for (const text of whole) expect(asked({ app: "omo", state: "blocked", kind: "question" }, text)).toBe(true);
  });

  test("shown only in part, it is for a person", () => {
    const part = screen("2.1.356-36x23-question-multiple-choice-question-first.txt");
    expect(WORDS.map((status) => asked(status, part))).toEqual(WORDS.map(() => true));
  });
});

describe("an agent that waits with nothing readable on its screen", () => {
  test.each([
    ["a question of an agent without a reader", { app: "omo", state: "blocked", kind: "question" }],
    ["a sign-in", { app: "codex", state: "blocked", kind: "auth" }],
    ["no reason", { app: "omo", state: "blocked" }],
    ["Claude Code's word alone", claude()],
  ] as const)("%s is for a person", (_, status) => {
    expect(asked(status, "Continue? [Y/n] ")).toBe(true);
  });
});

describe("a word for the state that is not known", () => {
  test.each(["waiting", "paused", "BLOCKED", ""])("%j counts as waiting", (state) => {
    expect(asked({ app: "omo", state }, "Continue? [Y/n] ")).toBe(true);
    expect(asked({ app: "claude-code", state, kind: "permission" }, "")).toBe(true);
  });

  test.each(["idle", "working", "done", "error"])("%j does not", (state) => {
    expect(asked({ app: "omo", state }, "~/work $ ")).toBe(false);
  });
});

describe("an agent that says it does not wait", () => {
  const LOGIN = [
    "  Login",
    "",
    "  Select login method:",
    "",
    "  ❯ 1. Claude account with subscription",
    "    2. Anthropic Console account",
    "",
    "  esc to cancel",
  ].join("\n");
  const idle: Status = { app: "claude-code", state: "idle" };

  test("with a menu up, it is for a person", () => {
    expect(asked(idle, LOGIN)).toBe(true);
    expect(asked(null, LOGIN)).toBe(true);
  });

  test.each([
    ["its input line below a numbered message", "❯ 1. fix the build\n  2. run the tests\n\n● Done.\n\n❯ "],
    ["a numbered list in its answer", "● Steps:\n  1. fix the build\n  2. run the tests\n\n❯ "],
    ["a shell", "~/work $ ls\nnotes.md\n~/work $ "],
    ["nothing", ""],
  ])("with %s, keys go through", (_, text) => {
    expect(asked(idle, text)).toBe(false);
    expect(asked(null, text)).toBe(false);
  });
});
