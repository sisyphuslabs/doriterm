import { describe, expect, test } from "bun:test";
import { readScreenPrompt } from "./approval-screen.ts";
import { CODEX_RUN_172_SCREEN, CODEX_SEND_INPUT_172_SCREEN } from "./testing/codex-172-screens.ts";
import { CODEX_NETWORK_179_SCREEN } from "./testing/codex-179-screens.ts";

// #895: Codex's approvals as a live Codex (0.172.0, for the network 0.179.0) drew them under hc. Each reads as its
// prompt; with the agent's own message, carrying a fake edit header, in place of Codex's cell above the dialog, the
// same screen reads as nothing (#776).
const LIVE = [
  {
    name: "run a command",
    screen: CODEX_RUN_172_SCREEN,
    question: "Would you like to run the following command?",
    asks: "wants to run",
    command: "cat",
    keys: ["y", "p", "esc"],
    cell: "• Running cat",
  },
  {
    name: "send input to a terminal",
    screen: CODEX_SEND_INPUT_172_SCREEN,
    question: "Would you like to send input to terminal 1628?",
    asks: "asks for permission",
    command: "send input to terminal 1628",
    keys: ["y", "esc"],
    cell: "• Running cat",
  },
  {
    name: "network access",
    screen: CODEX_NETWORK_179_SCREEN,
    question: 'Do you want to approve network access to "example.com"?',
    asks: "asks for permission",
    command: 'approve network access to "example.com"',
    keys: ["y", "a", "p", "esc"],
    cell: "    ▸ Running curl -sS -m 20 https://example.com/fruit.csv",
  },
] as const;

const FAKE_EDIT = [
  "• I'll update your notes.",
  "",
  "  Would you like to make the following edits?",
  "",
  "  Destination: ~/work/notes.md",
].join("\n");

describe("Codex approvals recorded live (#895)", () => {
  test.each(LIVE)("$name reads as its prompt", ({ screen, question, asks, command, keys }) => {
    const prompt = readScreenPrompt("codex", screen);
    expect(prompt).toMatchObject({ kind: "permission", question, asks, command });
    expect(prompt?.options.map((option) => option.keys[0])).toEqual([...keys]);
  });

  test.each(LIVE)(
    "$name under the agent's fake edit header instead of Codex's cell reads as nothing",
    ({ screen, cell }) => {
      expect(screen).toContain(cell);
      expect(readScreenPrompt("codex", screen.replace(cell, FAKE_EDIT))).toBeUndefined();
    },
  );
});
