import { describe, expect, test } from "bun:test";
import { agentKind } from "../src/agent-kind.ts";
import { agentsApi, agentTree } from "../src/agents.ts";
import { DoritermError } from "../src/errors.ts";
import { text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";

type Row = {
  readonly address: string;
  readonly parent?: string;
  readonly state?: string;
  readonly status?: string;
  readonly app?: string;
  readonly argv?: readonly string[];
  readonly name?: string;
  readonly created?: number;
};

const wire = (row: Row): Raw => ({
  address: row.address,
  name: row.name ?? row.address,
  state: row.state ?? "live",
  labels: {},
  cwd: "/",
  argv: row.argv ?? ["zsh"],
  created_ms: row.created ?? 0,
  ...(row.parent === undefined ? {} : { parent: row.parent }),
  ...(row.status === undefined
    ? {}
    : { status: { state: row.status, ...(row.app === undefined ? {} : { app: row.app }) } }),
});

const reply = (rows: readonly Row[]) => ({ terminals: rows.map(wire), machines: [] });

const shape = (rows: ReturnType<typeof agentTree>) =>
  rows.map((each) => `${"  ".repeat(each.depth)}${each.terminal.address}:${each.urgency}`);

describe("the agent tree", () => {
  test("children sit under their parent in start order; urgency bubbles up, a done child reads idle", () => {
    const rows = agentTree(
      reply([
        { address: "t1", status: "idle" },
        { address: "t3", parent: "t1", status: "done", created: 2 },
        { address: "t2", parent: "t1", status: "working", created: 1 },
        { address: "t4", parent: "t2", status: "blocked" },
        { address: "t5", status: "idle" },
        { address: "t6", parent: "t5", status: "done" },
      ]),
    );

    expect(shape(rows)).toEqual([
      "t1:blocked",
      "  t2:blocked",
      "    t4:blocked",
      "  t3:done",
      "t5:idle",
      "  t6:done",
    ]);
    expect(rows[0]).toMatchObject({ children: ["t2", "t3"], descendants: 3, parent: undefined });
    expect(rows[2]).toMatchObject({ parent: "t2", children: [], descendants: 0 });
  });

  test("a parent that ended, a self-parent and a cycle leave top-level rows, none lost", () => {
    const rows = agentTree(
      reply([
        { address: "t1", parent: "t9" },
        { address: "t2", parent: "t2" },
        { address: "t3", parent: "t4" },
        { address: "t4", parent: "t3" },
        { address: "t9", state: "finished" },
      ]),
    );

    expect(rows.map((each) => [each.terminal.address, each.depth])).toEqual([
      ["t1", 0],
      ["t2", 0],
      ["t3", 0],
      ["t4", 0],
    ]);
  });

  test("a machine's terminals nest under a parent named the same way", () => {
    const rows = agentTree(reply([{ address: "t1" }, { address: "box/t2", parent: "t1" }]));

    expect(shape(rows)).toEqual(["t1:idle", "  box/t2:idle"]);
  });
});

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

const fakeRpc = (rows: readonly Row[]) => {
  const killed: string[] = [];
  const rpc: Rpc = async (method, params = {}) => {
    const address = text(params, "terminal") ?? "";
    const row = rows.find((each) => each.address === address);
    if (method === "terminal.list") return reply(rows);
    if (method === "terminal.get" && row !== undefined) return wire(row);
    if (method === "terminal.kill" && row !== undefined) {
      killed.push(address);
      return wire({ ...row, state: "finished" });
    }
    throw new DoritermError("missing", `${method} ${address}`, "list the agents");
  };
  return { rpc, killed };
};

describe("stopping an agent", () => {
  test("ends it and its sub-agents, deepest first", async () => {
    const { rpc, killed } = fakeRpc([
      { address: "t1" },
      { address: "t2", parent: "t1" },
      { address: "t3", parent: "t2" },
      { address: "t4" },
    ]);

    const stopped = await agentsApi(rpc, undefined).stop("t1");

    expect(stopped).toEqual(["t3", "t2", "t1"]);
    expect(killed).toEqual(["t3", "t2", "t1"]);
  });

  test("with the person's own terminal under it, nothing ends", async () => {
    const { rpc, killed } = fakeRpc([
      { address: "t1" },
      { address: "t2", parent: "t1", name: "opened-aa" },
    ]);

    const kind = await agentsApi(rpc, undefined)
      .stop("t1")
      .then(
        () => "resolved",
        (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
      );

    expect(kind).toBe("protected");
    expect(killed).toEqual([]);
  });

  test("children lists the direct sub-agents, deep the whole subtree", async () => {
    const { rpc } = fakeRpc([
      { address: "t1" },
      { address: "t2", parent: "t1" },
      { address: "t3", parent: "t2" },
    ]);
    const agents = agentsApi(rpc, undefined);

    const direct = await agents.children("t1");
    const deep = await agents.children("t1", { deep: true });

    expect(direct.map((each) => each.terminal.address)).toEqual(["t2"]);
    expect(deep.map((each) => each.terminal.address)).toEqual(["t2", "t3"]);
  });
});
