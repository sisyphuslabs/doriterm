import { describe, expect, test } from "bun:test";
import { hasPromptReader, readScreenPrompt } from "./approval-screen.ts";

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

const AGY_IDLE_COMPOSER_SCREEN = [
  "kubectl --context prod rollout status deploy/web",
  "Run this command?",
  "1. Yes, allow once",
  "2. No, deny access",
  "↑/↓ navigate · 1-2 select · enter confirm · esc dismiss",
  "Deployment complete.",
  "────────────────────────────────────────────────────────────────────────",
  ">",
  "────────────────────────────────────────────────────────────────────────",
  "? for shortcuts                                           auto · Gemini",
].join("\n");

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
    expect(readScreenPrompt("antigravity", AGY_IDLE_COMPOSER_SCREEN)).toBeUndefined();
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
