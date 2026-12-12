import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { isKind } from "../src/errors.ts";
import type { Raw } from "../src/json.ts";
import { fakeCore, space, tab } from "./support/fake-core.ts";

const TERMINALS = [
  { address: "t1", name: "opened-1" },
  { address: "t2", name: "opened-2", labels: { owner: "agent" } },
  { address: "t3", name: "agent" },
];
const SPACES = [
  space("sp1", "Home", [tab("tb1", "mine", "t1"), tab("tb3", "agent", "t3")]),
  space("sp2", "x-dori", [tab("tb2", "theirs", "t2"), tab("tb9", "gone", "t9")]),
];

const setup = () => {
  const core = fakeCore({ terminals: TERMINALS, spaces: SPACES });
  return { core, dt: connect({ rpc: core.rpc }) };
};

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "done",
    (error: unknown) => (isKind(error, "protected") ? "protected" : String(error)),
  );

const reached = (core: ReturnType<typeof fakeCore>, method: string): number =>
  core.calls().filter((call) => call.method === method).length;

describe("the raw hc client and the person's terminals", () => {
  test.each(["t1", "t2"])(
    "%s cannot be killed, removed, relabelled or typed into",
    async (address) => {
      const { core, dt } = setup();

      const kinds = await Promise.all([
        kindOf(dt.hc.terminal.kill({ terminal: address })),
        kindOf(dt.hc.terminal.rm({ terminal: address })),
        kindOf(dt.hc.terminal.label({ terminal: address, labels: { x: "1" } })),
        kindOf(dt.hc.terminal.send({ terminal: address, text: "hi" })),
        kindOf(dt.hc.callAny("terminal.interrupt", { terminal: address })),
      ]);

      expect(kinds).toEqual(["protected", "protected", "protected", "protected", "protected"]);
      expect(
        [
          "terminal.kill",
          "terminal.rm",
          "terminal.label",
          "terminal.send",
          "terminal.interrupt",
        ].map((method) => reached(core, method)),
      ).toEqual([0, 0, 0, 0, 0]);
      expect(core.addresses()).toContain(address);
    },
  );

  test("no file is put into the person's terminal, whole or in pieces", async () => {
    const { core, dt } = setup();

    const kinds = await Promise.all([
      kindOf(dt.hc.terminal.put({ terminal: "t1", name: "a.png", data: "" })),
      kindOf(
        dt.hc.terminal.put_begin({
          terminal: "t1",
          name: "a.png",
          bytes: 1,
          transfer: "0".repeat(16),
        }),
      ),
    ]);

    expect(kinds).toEqual(["protected", "protected"]);
    expect(["terminal.put", "terminal.put_begin"].map((method) => reached(core, method))).toEqual([
      0, 0,
    ]);
  });

  test("the client hands out no rpc that skips the guard", () => {
    const { dt } = setup();

    expect(Object.keys(dt)).not.toContain("rpc");
  });

  test("params changed after the call cannot point it at the person's terminal or tabs", async () => {
    const { core, dt } = setup();
    const { version } = await dt.hc.doc.get({ name: "herdr-app" });
    const kill: Record<string, unknown> = { terminal: "t3" };
    const write: Record<string, unknown> = {
      name: "herdr-app",
      version,
      value: { spaces: SPACES },
    };

    const calls = [dt.hc.callAny("terminal.kill", kill), dt.hc.callAny("doc.set", write)];
    kill["terminal"] = "t1";
    write["value"] = { spaces: [] };
    await Promise.all(calls);

    const sent = (method: string) =>
      core
        .calls()
        .filter((call) => call.method === method)
        .map((call) => call.params);
    expect(sent("terminal.kill")).toEqual([{ terminal: "t3" }]);
    expect(sent("doc.set")).toEqual([{ name: "herdr-app", version, value: { spaces: SPACES } }]);
  });

  test("a core that hosts the person's terminal is not stopped or restarted", async () => {
    const { core, dt } = setup();

    const kinds = await Promise.all([
      kindOf(dt.hc.callAny("server.stop")),
      kindOf(dt.hc.callAny("server.restart")),
    ]);

    expect(kinds).toEqual(["protected", "protected"]);
    expect([reached(core, "server.stop"), reached(core, "server.restart")]).toEqual([0, 0]);
  });

  test("a core whose own terminals are all agents' is stopped, whatever another machine hosts", async () => {
    const core = fakeCore({
      terminals: [
        { address: "t3", name: "agent" },
        { address: "build/t1", name: "opened-9" },
      ],
      answers: { "server.stop": () => ({}) },
    });
    const dt = connect({ rpc: core.rpc });

    await dt.hc.callAny("server.stop");

    expect(reached(core, "server.stop")).toBe(1);
  });

  test("params that do not go on the wire as an object are refused, not sent as an empty call", async () => {
    const { core, dt } = setup();
    const positional = { toJSON: () => ["sleep 100"] };

    const kind = await dt.hc.callAny("terminal.run", positional).then(
      () => "done",
      (error: unknown) => (isKind(error, "usage") ? "usage" : String(error)),
    );

    expect(kind).toBe("usage");
    expect(reached(core, "terminal.run")).toBe(0);
  });

  test("an agent's terminal is changed, and reading the person's terminal is allowed", async () => {
    const { core, dt } = setup();

    await dt.hc.terminal.kill({ terminal: "t3" });
    const read = await kindOf(dt.hc.terminal.get({ terminal: "t1" }));

    expect(reached(core, "terminal.kill")).toBe(1);
    expect(read).toBe("done");
  });

  test("a layout write that moves, renames or drops a tab showing the person's or an unknown terminal is refused", async () => {
    const { core, dt } = setup();
    const { version } = await dt.hc.doc.get({ name: "herdr-app" });
    const write = (spaces: readonly Raw[]) =>
      kindOf(dt.hc.doc.set({ name: "herdr-app", version, value: { spaces } }));

    const kinds = await Promise.all([
      write([space("sp1", "Home", [tab("tb3", "agent", "t3")]), SPACES[1] ?? {}]),
      write([
        space("sp1", "Home", [tab("tb1", "renamed", "t1"), tab("tb3", "agent", "t3")]),
        SPACES[1] ?? {},
      ]),
      write([SPACES[0] ?? {}, space("sp2", "x-dori", [tab("tb2", "theirs", "t2")])]),
      write([
        space("sp1", "Renamed", [tab("tb1", "mine", "t1"), tab("tb3", "agent", "t3")]),
        SPACES[1] ?? {},
      ]),
    ]);

    expect(kinds).toEqual(["protected", "protected", "protected", "protected"]);
    expect(reached(core, "doc.set")).toBe(0);
  });

  test("a layout write that keeps those tabs as they are goes through, whatever the key order", async () => {
    const { core, dt } = setup();
    const { version } = await dt.hc.doc.get({ name: "herdr-app" });
    const reordered = ({ root, name, id }: Raw): Raw => ({ root, name, id });

    await dt.hc.doc.set({
      name: "herdr-app",
      version,
      value: {
        spaces: [
          space("sp1", "Home", [reordered(tab("tb1", "mine", "t1"))]),
          SPACES[1] ?? {},
          space("sp3", "y-dori", [tab("tb3", "agent", "t3")]),
        ],
      },
    });

    expect(reached(core, "doc.set")).toBe(1);
  });
});
