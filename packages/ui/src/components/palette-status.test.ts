import { describe, expect, test } from "bun:test";
import type { Command } from "./command-palette.tsx";
import { agentCount, shownStatus, statusCounts, withStatus } from "./palette-status.ts";
import type { AgentStatus } from "./status.tsx";

const agent = (id: string, status: AgentStatus): Command => ({ id, label: id, group: "Agents", status });
const action = (id: string): Command => ({ id, label: id, group: "Actions" });

describe("the palette's state filter (#1454)", () => {
  const commands = [agent("a", "idle"), agent("b", "blocked"), action("x"), agent("c", "working"), agent("d", "idle")];

  test("counts each state the agent rows are in, most urgent first", () => {
    expect(statusCounts(commands)).toEqual([
      { status: "blocked", count: 1 },
      { status: "working", count: 1 },
    ]);
  });

  test("at most the two most urgent states, and never an offline machine's, so the row stays within 2-3 segments", () => {
    const every = [
      agent("a", "idle"),
      agent("b", "done"),
      agent("c", "working"),
      agent("d", "blocked"),
      agent("e", "unknown"),
    ];
    // Done is the second most urgent state, as everywhere (#3020).
    expect(statusCounts(every).map(({ status }) => status)).toEqual(["blocked", "done"]);
    expect(statusCounts([agent("a", "idle"), agent("e", "unknown")])).toEqual([]);
  });

  test("one state, or no agents, filters nothing: no counts at all", () => {
    expect(statusCounts([agent("a", "idle"), agent("b", "idle"), action("x")])).toEqual([]);
    expect(statusCounts([action("x")])).toEqual([]);
    expect(statusCounts([])).toEqual([]);
  });

  test("a chosen state keeps only its agent rows; none keeps every row", () => {
    expect(withStatus(commands, "idle").map((command) => command.id)).toEqual(["a", "d"]);
    expect(withStatus(commands, null)).toBe(commands);
  });

  test("a chosen state that is no longer shown falls back to every row: it emptied", () => {
    const counts = statusCounts(commands);
    expect(shownStatus(counts, "blocked")).toBe("blocked");
    expect(shownStatus(counts, "done")).toBeNull();
    expect(shownStatus([], "idle")).toBeNull();
    expect(shownStatus(counts, null)).toBeNull();
  });

  test("a chosen state that is no longer shown falls back to every row: more urgent states pushed it out", () => {
    // Open on Idle, then a blocked and a done agent appear: Idle still has a row, but only the two most urgent show.
    const before = [agent("a", "idle"), agent("b", "working")];
    expect(shownStatus(statusCounts(before), "idle")).toBe("idle");
    const after = [...before, agent("c", "blocked"), agent("d", "done")];
    expect(withStatus(after, "idle")).toHaveLength(1);
    expect(statusCounts(after).map(({ status }) => status)).toEqual(["blocked", "done"]);
    expect(shownStatus(statusCounts(after), "idle")).toBeNull();
  });

  test("All counts every agent, the states without a segment and an offline machine's included", () => {
    const many = [
      agent("a", "blocked"),
      agent("b", "working"),
      agent("c", "done"),
      agent("d", "idle"),
      agent("e", "unknown"),
      action("x"),
    ];
    expect(statusCounts(many)).toHaveLength(2);
    expect(agentCount(many)).toBe(5);
    expect(withStatus(many, null).filter((command) => command.status !== undefined)).toHaveLength(agentCount(many));
  });
});
