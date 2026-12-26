import { describe, expect, test } from "bun:test";
import { agentKind } from "../src/agent-kind.ts";

describe("agent kinds", () => {
  test.each([
    [{ app: "claude-code", foreground: undefined, argv: ["zsh"] }, "claude"],
    [
      {
        app: undefined,
        foreground: { name: "node", argv: ["node", "/x/node_modules/@openai/codex/bin/codex.js"] },
        argv: [],
      },
      "codex",
    ],
    [
      {
        app: undefined,
        foreground: undefined,
        argv: ["env", "A=1", "bash", "-lc", "omo --continue"],
      },
      "omo",
    ],
    [{ app: undefined, foreground: { name: "agent", argv: [] }, argv: [] }, "cursor"],
    [{ app: undefined, foreground: undefined, argv: ["zsh"] }, null],
  ] as const)("%p runs %p", (running, kind) => {
    expect(agentKind(running)).toBe(kind);
  });
});
