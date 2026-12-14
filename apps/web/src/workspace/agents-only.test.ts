import type { Terminal } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { agentGroups } from "./sidebar-model.ts";

const base = (address: string, argv: readonly string[], fields: Partial<Terminal> = {}): Terminal => ({
  address,
  argv: [...argv],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work/api",
  labels: { space: "api" },
  screen: "exact",
  state: "live",
  ...fields,
});

const reporting = (address: string, state: string, fields: Partial<Terminal> = {}): Terminal =>
  base(address, ["omo"], { reported: true, status: { state }, ...fields });

const listed = (terminals: readonly Terminal[]) =>
  agentGroups(terminals, 0, "status").map((group) => [group.key, group.count, group.agents.map((agent) => agent.id)]);

describe("the Agents list lists agents, never a bare shell (#3408)", () => {
  test("a shell at its prompt is no row and no count, the agents beside it keep theirs", () => {
    const fleet = [
      base("zsh", ["/bin/zsh"]),
      base("bash", ["bash", "-l"]),
      base("fish", ["fish"], { foreground: { argv: ["fish"], name: "fish", pid: 4, cwd: "/work/api" } }),
      reporting("t1", "working"),
      reporting("t2", "idle"),
      base("t3", ["claude"]),
    ];
    expect(listed(fleet)).toEqual([
      ["working", 1, ["t1"]],
      ["idle", 2, ["t2", "t3"]],
    ]);
  });

  test("only shells: the list has no group at all", () => {
    expect(listed([base("zsh", ["zsh"]), base("sh", ["sh"])])).toEqual([]);
  });

  test("a shell running an agent in front is listed by that agent", () => {
    const front = { argv: ["codex"], name: "codex", pid: 7, cwd: "/work/api" };
    expect(listed([base("t1", ["zsh"], { foreground: front })])).toEqual([["idle", 1, ["t1"]]]);
  });

  test("an agent that reported once and fell silent stays listed in Idle", () => {
    expect(listed([base("t1", ["sh"], { reported: true, status: null })])).toEqual([["idle", 1, ["t1"]]]);
  });

  test("every state of an agent stays listed, done and needing you included", () => {
    const fleet = [reporting("t1", "done"), reporting("t2", "blocked"), reporting("t3", "error")];
    expect(listed(fleet)).toEqual([
      ["blocked", 2, ["t2", "t3"]],
      ["done", 1, ["t1"]],
    ]);
  });

  test("a sub-agent stays under its agent; a shell that started an agent stays as the head of its branch", () => {
    const fleet = [
      reporting("t1", "working"),
      reporting("t2", "idle", { parent: "t1" }),
      base("t3", ["zsh"], { parent: "t1" }),
      base("t4", ["zsh"]),
      reporting("t5", "blocked", { parent: "t4" }),
    ];
    const groups = agentGroups(fleet, 0, "status");
    expect(groups.map((group) => [group.key, group.agents.map((agent) => `${agent.id}@${agent.depth}`)])).toEqual([
      ["blocked", ["t4@0", "t5@1"]],
      ["working", ["t1@0", "t2@1"]],
    ]);
    expect(groups.flatMap((group) => group.agents).some((agent) => agent.ownerless === true)).toBe(false);
  });
});
