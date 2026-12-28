import { describe, expect, test } from "bun:test";
import { agentsApi, agentTree, SIGN_IN } from "../src/agents.ts";
import { coreError, DoritermError } from "../src/errors.ts";
import { text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";

type Row = {
  readonly address: string;
  readonly parent?: string;
  readonly state?: string;
  readonly status?: string;
  readonly records?: Raw;
  readonly reported?: boolean;
  readonly app?: string;
  readonly argv?: readonly string[];
  readonly name?: string;
  readonly created?: number;
  readonly removeOnExit?: boolean;
  readonly unreachable?: boolean;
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
  ...(row.records === undefined ? {} : { records: row.records }),
  reported: row.reported ?? (row.status !== undefined || row.records !== undefined),
  ...(row.status === undefined
    ? {}
    : { status: { state: row.status, ...(row.app === undefined ? {} : { app: row.app }) } }),
});

const reply = (rows: readonly Row[]) => ({ terminals: rows.map(wire), machines: [] });

type Status = ReturnType<typeof agentTree>[number]["status"];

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

describe("an agent's status is the app's", () => {
  const PERMISSION = { state: "blocked", kind: "permission", msg: "Run it?" };
  test.each<readonly [string, Omit<Row, "address">, Status]>([
    ["a tool needs the person", { status: "idle", records: { tool: PERMISSION } }, "blocked"],
    ["a tool is at work", { status: "idle", records: { a: { state: "working" } } }, "working"],
    [
      "one tool works, another needs the person",
      { status: "working", records: { a: { state: "working" }, b: PERMISSION } },
      "blocked",
    ],
    [
      "a tool works on after the agent is done",
      { status: "done", records: { a: { state: "working" } } },
      "done",
    ],
    [
      "a tool asks after the agent is done",
      { status: "done", records: { b: PERMISSION } },
      "blocked",
    ],
    ["a tool is done", { status: "idle", records: { a: { state: "done" } } }, "idle"],
    ["a known agent never reported", { argv: ["codex"] }, "unknown"],
    ["a known agent took its report back", { argv: ["codex"], reported: true }, "idle"],
    ["another program never reported", { argv: ["sleep", "600"] }, "idle"],
    ["the word is outside the protocol", { status: "constructor" }, "idle"],
  ])("%s", (_, row, status) => {
    expect(agentTree(reply([{ address: "t1", ...row }]))[0]?.status).toBe(status);
  });

  test("a blocked tool's own words are the row's", () => {
    const [row] = agentTree(
      reply([{ address: "t1", status: "idle", records: { tool: PERMISSION } }]),
    );

    expect(row).toMatchObject({ why: "permission", message: "Run it?" });
  });

  test("of a sign-in only that it waits is told, whichever program waits for it", () => {
    const auth = { state: "blocked", kind: "auth", msg: "enter code 4821" };
    const rows = agentTree(reply([{ address: "t1", status: "idle", records: { tool: auth } }]));

    expect(rows[0]).toMatchObject({ status: "blocked", why: "auth", message: SIGN_IN });
    expect(JSON.stringify(rows.map(({ message }) => message))).not.toContain("4821");
  });
});

test("a done agent stays done above a sub-agent that works", () => {
  const [parent] = agentTree(
    reply([
      { address: "t1", status: "done" },
      { address: "t2", parent: "t1", status: "working" },
    ]),
  );

  expect(parent?.urgency).toBe("done");
});

const fakeRpc = (rows: readonly Row[]) => {
  const killed: string[] = [];
  const ended: string[] = [];
  const events: string[] = [];
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
  const rpc: Rpc = async (method, params = {}) => {
    const address = text(params, "terminal") ?? "";
    const row = rows.find((each) => each.address === address);
    if (method === "terminal.list") return reply(rows);
    if (row === undefined || (row.removeOnExit === true && ended.includes(address)))
      throw coreError("not_found", `hc ${method}: no terminal "${address}"`);
    if (method === "terminal.get") return wire(row);
    if (method === "terminal.kill") {
      killed.push(address);
      events.push(`kill ${address}`);
      if (row.unreachable === true) throw coreError("unavailable", `hc ${method}: link down`);
      await nextTurn();
      ended.push(address);
      events.push(`ended ${address}`);
      // As in hc: a removeOnExit terminal is gone before its own kill can answer.
      if (row.removeOnExit === true)
        throw coreError("not_found", `hc ${method}: ${address} was removed`);
      return wire({ ...row, state: "finished" });
    }
    throw new Error(`the fake core has no ${method}`);
  };
  return { rpc, killed, events, leaves: (address: string) => ended.push(address) };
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

  test("a sub-agent hc removes as it ends does not keep its parent running", async () => {
    const { rpc, killed } = fakeRpc([
      { address: "t1" },
      { address: "t2", parent: "t1" },
      { address: "t3", parent: "t2", removeOnExit: true },
    ]);

    expect(await agentsApi(rpc, undefined).stop("t1")).toEqual(["t3", "t2", "t1"]);
    expect(killed).toEqual(["t3", "t2", "t1"]);
  });

  test("a sub-agent that left before its turn does not keep its parent running", async () => {
    const fake = fakeRpc([{ address: "t1" }, { address: "t2", parent: "t1", removeOnExit: true }]);
    const rpc: Rpc = async (method, params) => {
      const answer = await fake.rpc(method, params);
      if (method === "terminal.list") fake.leaves("t2");
      return answer;
    };

    await agentsApi(rpc, undefined).stop("t1");

    expect(fake.killed).toEqual(["t1"]);
  });

  test("siblings end together, their parent only after the last of them", async () => {
    const { rpc, events } = fakeRpc([
      { address: "t1" },
      { address: "t2", parent: "t1" },
      { address: "t3", parent: "t1" },
    ]);

    await agentsApi(rpc, undefined).stop("t1");

    expect(events).toEqual(["kill t2", "kill t3", "ended t2", "ended t3", "kill t1", "ended t1"]);
  });

  test("one that cannot be ended is thrown after its siblings ended, its parent left alone", async () => {
    const { rpc, events } = fakeRpc([
      { address: "t1" },
      { address: "t2", parent: "t1", unreachable: true },
      { address: "t3", parent: "t1" },
    ]);

    const code = await agentsApi(rpc, undefined)
      .stop("t1")
      .then(
        () => "resolved",
        (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
      );

    expect(code).toBe("unavailable");
    expect(events).toEqual(["kill t2", "kill t3", "ended t3"]);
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
