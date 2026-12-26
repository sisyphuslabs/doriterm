import { describe, expect, test } from "bun:test";
import { answerApproval, readApprovalRecord } from "./approval-answer.ts";
import { markApproval } from "./approval-prompt.ts";
import { replyKeys } from "./approval-reply.ts";
import { hasPromptReader, readScreenPrompt } from "./approval-screen.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import { terminalAt } from "./testing/approval-terminal.ts";

const AGY_COMMAND_SCREEN = [
  "> deploy the service",
  "Checking rollout status.",
  "────────────────────────────────────────────",
  "kubectl --context prod rollout status deploy/web",
  "Run this command?",
  "❯ 1. Yes, allow once",
  "  2. Yes, allow for this conversation",
  "  3. No, deny access",
  "↑/↓ navigate · 1-3 select · enter confirm · esc dismiss",
].join("\n");

const AGY_FILE_EDIT_SCREEN = [
  "────────────────────────────────────────────",
  "Edit: src/server.ts",
  "Accept this file edit?",
  "❯ 1. Yes, accept this change",
  "  2. No, reject this change",
  "Esc disabled during file edits · press 1 to accept or 2 to reject.",
].join("\n");

const AGY_QUESTION_SCREEN = [
  "> help me choose",
  "Question 1/2: Which transport should we use? · esc to discard",
  "❯ 1. WebSocket binary",
  "  2. WebRTC",
  "  3. Write-in",
].join("\n");

const AGY_MULTI_QUESTION_SCREEN = [
  "Question 1/1: Select modules to enable · esc to discard",
  "❯ [x] Audio listen",
  "  [ ] Owner uplink STT",
  "  [ ] Text say",
  "Space to toggle · Enter to submit",
].join("\n");

const WRITE_IN_FOCUSED = AGY_QUESTION_SCREEN.replace("❯ 1.", "  1.").replace("  3. Write-in", "❯ 3. Write-in...");
const WRITE_IN_OPEN = [WRITE_IN_FOCUSED, "  Your answer:", "  ", "enter Submit · esc Back"].join("\n");

const IDLE_COMPOSER = [
  "────────────────────────────────────────────────────────────────────────",
  ">",
  "────────────────────────────────────────────────────────────────────────",
  "? for shortcuts                                           auto · Gemini",
].join("\n");

const phone = { by: "phone", client: "phone-1" };
function questionAt(screen: string) {
  const terminal = terminalAt("t3", { app: "antigravity", kind: "question", state: "blocked" });
  const mark = markApproval(terminal, screen);
  if (mark === undefined) throw new Error("no Antigravity question");
  return { terminal, mark, core: new MemoryApprovalCore(terminal, screen) };
}

describe("Antigravity CLI prompt reader", () => {
  test("antigravity is registered as a prompt reader", () => {
    expect(hasPromptReader("antigravity")).toBe(true);
  });

  test("reads a command permission dialog at the bottom of the screen", () => {
    const prompt = readScreenPrompt("antigravity", AGY_COMMAND_SCREEN);
    expect(prompt).toMatchObject({
      agent: "Antigravity",
      kind: "permission",
      asks: "wants to run",
      question: "Run this command?",
      command: "kubectl --context prod rollout status deploy/web",
      context: ["Checking rollout status."],
      cursor: "1",
      cancel: { key: "esc", label: "Dismiss" },
    });
    expect(prompt?.options.map((option) => [option.id, option.label, option.keys, option.declines])).toEqual([
      ["1", "Yes, allow once", ["1"], false],
      ["2", "Yes, allow for this conversation", ["2"], false],
      ["3", "No, deny access", ["3"], true],
    ]);
  });

  test("omits cancel and extracts file path when Esc is disabled during file edits", () => {
    const prompt = readScreenPrompt("antigravity", AGY_FILE_EDIT_SCREEN);
    expect(prompt).toMatchObject({
      agent: "Antigravity",
      kind: "permission",
      asks: "wants to edit",
      question: "Accept this file edit?",
      command: "src/server.ts",
      files: ["src/server.ts"],
    });
    expect(prompt?.cancel).toBeUndefined();
    expect(prompt?.options.map((option) => [option.id, option.declines])).toEqual([
      ["1", false],
      ["2", true],
    ]);
  });

  test("reads single-select and multi-select question dialogs", () => {
    const single = readScreenPrompt("antigravity", AGY_QUESTION_SCREEN);
    expect(single).toMatchObject({
      agent: "Antigravity",
      kind: "question",
      question: "Which transport should we use?",
      multi: false,
      step: { index: 1, count: 2, titles: [] },
      cursor: "1",
      cancel: { key: "esc", label: "Discard" },
    });
    expect(single?.options[2]?.typed).toBe(true);

    const multi = readScreenPrompt("antigravity", AGY_MULTI_QUESTION_SCREEN);
    expect(multi).toMatchObject({
      agent: "Antigravity",
      kind: "question",
      question: "Select modules to enable",
      multi: true,
      submit: "enter",
      cancel: { key: "esc", label: "Discard" },
    });
    expect(multi?.options.map((option) => [option.label, option.checked])).toEqual([
      ["Audio listen", true],
      ["Owner uplink STT", false],
      ["Text say", false],
    ]);
  });

  test("moving the cursor keeps the same block while updating cursor", () => {
    const moved = AGY_COMMAND_SCREEN.replace("❯ 1. Yes, allow once", "  1. Yes, allow once").replace(
      "  3. No, deny access",
      "❯ 3. No, deny access",
    );
    const before = readScreenPrompt("antigravity", AGY_COMMAND_SCREEN);
    const after = readScreenPrompt("antigravity", moved);
    expect(after?.block).toBe(before?.block ?? "unread");
    expect(after?.cursor).toBe("3");
  });

  test("toggling a checkbox produces a different block", () => {
    const toggled = AGY_MULTI_QUESTION_SCREEN.replace("  [ ] Owner uplink STT", "  [x] Owner uplink STT");
    const before = readScreenPrompt("antigravity", AGY_MULTI_QUESTION_SCREEN);
    const after = readScreenPrompt("antigravity", toggled);
    expect(after?.block).not.toBe(before?.block ?? "unread");
  });

  test("ignores an older dialog once regular output or the idle composer sits below it", () => {
    for (const screen of [AGY_QUESTION_SCREEN, AGY_COMMAND_SCREEN, AGY_MULTI_QUESTION_SCREEN]) {
      for (const suffix of ["Deployment complete.", IDLE_COMPOSER]) {
        expect(readScreenPrompt("antigravity", [screen, suffix].join("\n"))).toBeUndefined();
      }
    }
  });

  test("only a continuation aligned with the label extends a numbered option", () => {
    const wrapped = AGY_QUESTION_SCREEN.replace("WebSocket binary", "WebSocket\n     binary");
    expect(questionAt(wrapped).mark.prompt.options[0]?.label).toBe("WebSocket binary");
    expect(readScreenPrompt("antigravity", wrapped + "\n  Output resumed.")).toBeUndefined();
  });

  test("unchecks the first box and checks the second before submitting", async () => {
    const { core, mark } = questionAt(AGY_MULTI_QUESTION_SCREEN);
    expect(await answerApproval(core, mark, { kind: "checked", options: ["2"] }, phone, 1)).toEqual({ kind: "sent" });
    expect(core.pressed).toEqual([{ address: "t3", keys: ["space", "down", "space", "enter"] }]);
    expect(await readApprovalRecord(core, mark)).toMatchObject({ choice: "Owner uplink STT", outcome: "sent" });
  });

  test("starts at the live cursor and moves from each changed row to the next", async () => {
    const { core, mark, terminal } = questionAt(AGY_MULTI_QUESTION_SCREEN);
    core.show(terminal, AGY_MULTI_QUESTION_SCREEN.replace("❯ [x]", "  [x]").replace("  [ ] Text", "❯ [ ] Text"));
    expect(await answerApproval(core, mark, { kind: "checked", options: ["3"] }, phone, 1)).toEqual({ kind: "sent" });
    expect(core.pressed).toEqual([{ address: "t3", keys: ["up", "up", "space", "down", "down", "space", "enter"] }]);
  });

  test("does not submit a change when the cursor is missing", async () => {
    const { core, mark } = questionAt(AGY_MULTI_QUESTION_SCREEN.replace("❯", " "));
    expect(replyKeys(mark.prompt, { kind: "checked", options: ["1"] })).toEqual(["enter"]);
    expect(await answerApproval(core, mark, { kind: "checked", options: ["2"] }, phone, 1)).toEqual({ kind: "stale" });
    expect(core.pressed).toEqual([]);
  });

  test("pastes once after the selected write-in row opens its answer editor", async () => {
    const screen = AGY_QUESTION_SCREEN.replace("Write-in", "Write-in...");
    const { core, mark } = questionAt(screen);
    core.showAfterKeys(WRITE_IN_OPEN);
    const reply = { kind: "text", option: "3", text: "Server-sent events" } as const;
    expect(await answerApproval(core, mark, reply, phone, 1, { pause: () => Promise.resolve() })).toEqual({
      kind: "sent",
    });
    expect(core.pressed).toEqual([{ address: "t3", keys: ["3"] }]);
    expect(core.sent).toEqual([{ address: "t3", text: reply.text }]);
  });

  test("an already open editor receives only the text, without a stray option number", async () => {
    const { core, mark } = questionAt(WRITE_IN_OPEN);
    const reply = { kind: "text", option: "3", text: "Server-sent events" } as const;
    expect(await answerApproval(core, mark, reply, phone, 1, { pause: () => Promise.resolve() })).toEqual({
      kind: "sent",
    });
    expect(core.pressed).toEqual([]);
    expect(core.sent).toEqual([{ address: "t3", text: reply.text }]);
  });

  test.each([
    ["a focused but unopened row", WRITE_IN_FOCUSED],
    ["a different question", WRITE_IN_OPEN.replace("Which transport", "Which database")],
    ["a later step", WRITE_IN_OPEN.replace("1/2", "2/2")],
  ])("does not paste into %s", async (_, next) => {
    const { core, mark } = questionAt(AGY_QUESTION_SCREEN.replace("Write-in", "Write-in..."));
    core.showAfterKeys(next);
    const reply = { kind: "text", option: "3", text: "Server-sent events" } as const;
    expect(await answerApproval(core, mark, reply, phone, 1, { pause: () => Promise.resolve() })).toMatchObject({
      kind: "unknown",
    });
    expect(core.sent).toEqual([]);
  });

  test("transcript text mimicking another dialog never outranks the live dialog below it", () => {
    const withTranscript = [
      "> deploy the service",
      "Question 1/1: Earlier question · esc to discard",
      "1. Old choice",
      "2. Other choice",
      "",
      ...AGY_COMMAND_SCREEN.split("\n").slice(1),
    ].join("\n");
    expect(readScreenPrompt("antigravity", withTranscript)).toMatchObject({
      kind: "permission",
      command: "kubectl --context prod rollout status deploy/web",
    });
  });

  test("Antigravity screens are not misread by Claude Code or Codex readers", () => {
    for (const screen of [AGY_COMMAND_SCREEN, AGY_FILE_EDIT_SCREEN, AGY_QUESTION_SCREEN, AGY_MULTI_QUESTION_SCREEN]) {
      expect(readScreenPrompt("claude-code", screen)).toBeUndefined();
      expect(readScreenPrompt("codex", screen)).toBeUndefined();
    }
  });
});
