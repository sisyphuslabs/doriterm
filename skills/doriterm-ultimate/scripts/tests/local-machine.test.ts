import { describe, expect, test } from "bun:test";
import { isKind } from "../src/errors.ts";
import { hcEvents } from "../src/events.ts";
import { connect } from "../sdk.ts";
import { fakeCore } from "./support/fake-core.ts";
import { fakePeer, noConfig, replyLine } from "./support/fake-peer.ts";

// This machine is `local` on the roster, so its terminals carry that name and `local/t3` reaches
// t3 as `build/t5` reaches t5 on build; hc itself only knows the bare address.
const core = () =>
  fakeCore({
    terminals: [
      { address: "t1", name: "opened-0a1b" },
      { address: "t3", name: "worker" },
      { address: "build/t5", name: "job" },
    ],
    machines: [{ name: "build", state: "connected" }],
    answers: {
      "terminal.read": () => ({ text: "screen" }),
      "terminal.wait": () => ({ ended: true, reason: "exited", exit_code: 0 }),
      "terminal.run": () => ({ address: "t8", state: "live" }),
    },
  });

const addressesSent = (fake: ReturnType<typeof core>): readonly unknown[] =>
  fake.calls().flatMap((call) => {
    const { terminal, parent } = call.params;
    return [terminal, parent].filter((each) => each !== undefined);
  });

describe("this machine's terminals", () => {
  test("rows from get and list name the machine: local here, the remote one's name there", async () => {
    const dt = connect({ rpc: core().rpc });

    expect((await dt.terminals.get("t3")).machine).toBe("local");
    expect(
      (await dt.terminals.list()).map(({ address, machine }) => ({ address, machine })),
    ).toEqual([
      { address: "t1", machine: "local" },
      { address: "t3", machine: "local" },
      { address: "build/t5", machine: "build" },
    ]);
  });

  test("box.terminals() of local and of a remote machine each list that machine's rows", async () => {
    const dt = connect({ rpc: core().rpc });

    const local = await (await dt.machines.get("local")).terminals();
    const build = await (await dt.machines.get("build")).terminals();

    expect(local.map((each) => each.address)).toEqual(["t1", "t3"]);
    expect(build.map((each) => each.address)).toEqual(["build/t5"]);
  });

  test("get(local/t3) is t3, and hc is asked for t3", async () => {
    const fake = core();
    const dt = connect({ rpc: fake.rpc });

    const row = await dt.terminals.get("local/t3");

    expect(row).toMatchObject({ address: "t3", machine: "local", name: "worker" });
    expect(addressesSent(fake)).toEqual(["t3"]);
  });

  test("every terminal handle call takes local/t3 and sends hc t3", async () => {
    const fake = core();
    const term = connect({ rpc: fake.rpc }).terminal("local/t3");

    await term.get();
    await term.read();
    await term.send("hi");
    await term.keys("enter");
    await term.interrupt();
    await term.wait();
    await term.label({ x: "y" });
    await term.kill();
    await term.remove();

    expect(new Set(addressesSent(fake))).toEqual(new Set(["t3"]));
  });

  test("the person's own terminal stays refused under its local/ address", async () => {
    const fake = core();

    const refused = await connect({ rpc: fake.rpc })
      .terminal("local/t1")
      .kill()
      .then(
        () => "done",
        (error: unknown) => (isKind(error, "protected") ? "protected" : String(error)),
      );

    expect(refused).toBe("protected");
    expect(fake.calls().map((call) => call.method)).not.toContain("terminal.kill");
  });

  test("run with parent local/t3 starts the child under t3", async () => {
    const fake = core();

    await connect({ rpc: fake.rpc }).run("true", { parent: "local/t3" });

    expect(fake.calls().find((call) => call.method === "terminal.run")?.params).toMatchObject({
      parent: "t3",
    });
  });

  test("agents.children and agents.stop take local/t3", async () => {
    const fake = core();
    const dt = connect({ rpc: fake.rpc });

    expect(await dt.agents.children("local/t3")).toEqual([]);
    expect(await dt.agents.stop("local/t3")).toEqual(["t3"]);
  });

  test("an event subscription on local/t3 asks hc for t3", async () => {
    const peer = fakePeer((socket) =>
      socket.write(replyLine({ jsonrpc: "2.0", id: 1, result: { seq: 1, terminals: [] } })),
    );
    const stream = hcEvents(
      { terminal: "local/t3", childrenOf: "local/t1" },
      { socket: peer.path },
      noConfig,
    );

    await stream.next();
    await stream.return?.();

    expect(JSON.parse(await peer.request).params).toEqual({ terminal: "t3", children_of: "t1" });
    peer.stop();
  });

  test("a remote address goes to hc as given", async () => {
    const fake = core();
    const dt = connect({ rpc: fake.rpc });

    expect((await dt.terminals.get("build/t5")).machine).toBe("build");
    await dt.terminal("build/t5").send("hi");

    expect(new Set(addressesSent(fake))).toEqual(new Set(["build/t5"]));
  });
});
