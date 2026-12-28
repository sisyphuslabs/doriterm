import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { connect } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";
import { restartWait } from "../src/hc-retry.ts";
import type { HcWhere } from "../src/hc-socket.ts";
import { hostControl } from "../src/host.ts";
import type { Raw } from "../src/json.ts";
import { hcRpc } from "../src/rpc.ts";
import { noConfig } from "./support/fake-peer.ts";
import { pausingClock, restartingCore, type Act, type Asked } from "./support/restarting-core.ts";
import { scratchDir, socketDir } from "./support/scratch.ts";

const failure = async (work: Promise<unknown>): Promise<DoritermError> => {
  const error = await work.then(
    (value) => value,
    (thrown: unknown) => thrown,
  );
  if (error instanceof DoritermError) return error;
  throw new Error(`expected a DoritermError, got ${JSON.stringify(error)}`);
};

type Core = ReturnType<typeof restartingCore>;
const methods = (core: Core): readonly string[] => core.asked.map(({ method }) => method);

/** The first request goes down with the core, which is back, with `next`, in the third pause. */
const throughOne = (core: Core, next: (asked: Asked) => Act) => {
  core.up(() => "dies");
  return pausingClock(10_000, (pause) => {
    if (pause === 3) core.up(next);
  });
};

const OWN = "dori.sent.task.1/0b8f1c1e-5a53-4b0e-9d5c-2f4f4d1c9a10";

describe("a read when the core restarts under it", () => {
  test("is sent again to the socket it began with, although that file was gone meanwhile", async () => {
    const core = restartingCore();
    const where: HcWhere = {
      ...noConfig,
      env: { XDG_RUNTIME_DIR: dirname(dirname(core.path)) },
      exists: existsSync,
    };
    const clock = throughOne(core, () => ({ result: "back" }));

    expect(await hcRpc({}, where, clock.restart)("terminal.read", { terminal: "t1" })).toBe("back");

    expect(core.asked).toEqual([
      { method: "terminal.read", params: { terminal: "t1" } },
      { method: "terminal.read", params: { terminal: "t1" } },
    ]);
    expect(clock.pauses).toEqual([10, 20, 40]);
  });

  test("begun while the core is away finds it by the folder its socket was in", async () => {
    const core = restartingCore();
    const where: HcWhere = {
      ...noConfig,
      env: { XDG_RUNTIME_DIR: dirname(dirname(core.path)) },
      exists: existsSync,
    };
    const clock = pausingClock(10_000, (pause) => {
      if (pause === 1) core.up(() => ({ result: 7 }));
    });

    expect(await hcRpc({}, where, clock.restart)("server.status")).toBe(7);
  });

  test("gives up after the limit, says how long it waited and that nothing was sent", async () => {
    const core = restartingCore();
    const clock = pausingClock(1000);

    const error = await failure(hcRpc({ socket: core.path }, noConfig, clock.restart)("doc.get"));

    expect([error.code, error.kind]).toEqual(["hc_unreachable", "unreachable"]);
    expect(error.message).toContain("waited 1 s");
    expect(error.hint).toContain("nothing was sent");
    expect(clock.pauses.reduce((sum, ms) => sum + ms, 0)).toBe(1000);
  });

  test("stops waiting with the signal's reason when it is aborted", async () => {
    const core = restartingCore();
    const controller = new AbortController();
    const reason = new Error("nobody listens any more");
    const clock = pausingClock(10_000, (pause) => {
      if (pause === 2) controller.abort(reason);
    });
    const call = hcRpc({ socket: core.path }, noConfig, clock.restart);

    expect(await call("server.status", {}, controller.signal).catch((e: unknown) => e)).toBe(
      reason,
    );
    expect(clock.pauses).toHaveLength(2);
  });

  test("a wait is sent again with the seconds it has left", async () => {
    const core = restartingCore();
    const clock = pausingClock(10_000, (pause) => {
      if (pause === 1) core.up(() => ({ result: {} }));
    });
    core.up(() => {
      clock.pass(19_990);
      return "dies";
    });

    await hcRpc({ socket: core.path }, noConfig, clock.restart)("terminal.wait", { timeout: 60 });

    expect(core.asked.map(({ params }) => params["timeout"])).toEqual([60, 40]);
  });

  test("an error the core answers is not a restart: it is asked once", async () => {
    const core = restartingCore();
    const clock = pausingClock(10_000);
    core.up(() => ({ error: "not_found" }));

    const error = await failure(hcRpc({ socket: core.path }, noConfig, clock.restart)("doc.get"));

    expect([error.code, core.asked.length, clock.pauses]).toEqual(["not_found", 1, []]);
  });
});

describe("a single write", () => {
  test.each<[string, Raw, string]>([
    ["terminal.run", { line: "make" }, "dt.terminals.list"],
    ["terminal.send", { terminal: "t1", text: "go" }, "term.read()"],
    ["machine.exec", { line: "make" }, "files.read"],
    ["file.write", { path: "/a", data: "" }, "files.read"],
    ["terminal.label", { terminal: "t1", labels: { owner: "a" } }, "term.get()"],
    ["terminal.label", { terminal: "t1", labels: { owner: "a", [OWN]: "1" } }, "term.get()"],
    ["terminal.wait", { terminal: "t1", output: "ready" }, "term.read()"],
    ["terminal.wait", { children: "any" }, "dt.terminals.list()"],
    // Without a version it replaces whatever is there, a newer value of somebody else's included.
    ["doc.set", { name: "d", value: 1 }, "dt.hc.doc.get()"],
    ["doc.set", { name: "d", value: 1, version: null }, "dt.hc.doc.get()"],
    ["thing.new", {}, "read the state"],
  ])("%s %j is sent once; a lost reply names what shows it", async (method, params, look) => {
    const core = restartingCore();
    const clock = throughOne(core, () => ({ result: {} }));

    const error = await failure(
      hcRpc({ socket: core.path }, noConfig, clock.restart)(method, params),
    );

    expect([error.code, error.kind]).toEqual(["hc_failed", "outcome_unknown"]);
    expect(error.hint).toContain(look);
    expect([methods(core), clock.pauses]).toEqual([[method], []]);
  });

  test("that found no core says at once that nothing was sent", async () => {
    const core = restartingCore();
    const clock = pausingClock(10_000);

    const error = await failure(
      hcRpc({ socket: core.path }, noConfig, clock.restart)("terminal.send", { terminal: "t1" }),
    );

    expect([error.code, error.kind, clock.pauses]).toEqual(["hc_unreachable", "unreachable", []]);
    expect(error.hint).toContain("nothing was sent");
  });
});

describe("a write that is safe to repeat", () => {
  test("a label named by its caller's own uuid is written again", async () => {
    const core = restartingCore();
    const clock = throughOne(core, () => ({ result: "marked" }));
    const label = { terminal: "t1", labels: { [OWN]: "1" } };

    const rpc = hcRpc({ socket: core.path }, noConfig, clock.restart);

    expect(await rpc("terminal.label", label)).toBe("marked");
    expect(core.asked.map(({ params }) => params)).toEqual([label, label]);
  });

  const ours = { spaces: [{ name: "a", id: "1" }] };
  const sameOtherOrder = { spaces: [{ id: "1", name: "a" }] };
  const setAgain = async (doc: Raw | "gone") => {
    const core = restartingCore();
    const clock = throughOne(core, ({ method }) => {
      if (method === "doc.set") return { error: "conflict" };
      return doc === "gone" ? { error: "internal" } : { result: doc };
    });
    const set = hcRpc({ socket: core.path }, noConfig, clock.restart);
    const params = { name: "d", version: 4, value: ours, on: "box" };
    const outcome = await set("doc.set", params).catch((error: unknown) =>
      error instanceof DoritermError ? error.code : error,
    );
    return { outcome, asked: core.asked };
  };

  test("a doc.set whose first try landed is a success, not a conflict its caller plans again", async () => {
    const { outcome, asked } = await setAgain({ version: 5, value: sameOtherOrder });

    expect(outcome).toEqual({ version: 5 });
    expect(asked.map(({ method }) => method)).toEqual(["doc.set", "doc.set", "doc.get"]);
    expect(asked[2]?.params).toEqual({ name: "d", on: "box" });
  });

  test.each<[string, Raw | "gone", string]>([
    ["another write took the version", { version: 5, value: { spaces: [] } }, "conflict"],
    ["later writes hide whose the version was", { version: 6, value: ours }, "hc_failed"],
    ["the document cannot be read", "gone", "hc_failed"],
  ])("a doc.set refused on its second try, when %s", async (_, doc, code) => {
    expect((await setAgain(doc)).outcome).toBe(code);
  });

  test("a doc.set whose reply was lost is outcome_unknown when the core stays away", async () => {
    const core = restartingCore();
    core.up(() => "dies");
    const clock = pausingClock(500);
    const rpc = hcRpc({ socket: core.path }, noConfig, clock.restart);

    const error = await failure(rpc("doc.set", { name: "d", version: 0, value: 1 }));

    expect([error.code, error.kind]).toEqual(["hc_failed", "outcome_unknown"]);
    expect(error.hint).toContain("dt.hc.doc.get()");
  });

  test("sends again what it sent first, whatever became of the caller's object", async () => {
    const core = restartingCore();
    const clock = throughOne(core, () => ({ result: { version: 1 } }));
    const params: Record<string, unknown> = { name: "d", version: 0, value: "first" };

    const call = hcRpc({ socket: core.path }, noConfig, clock.restart)("doc.set", params);
    params["value"] = "changed";
    await call;

    expect(core.asked.map((each) => each.params["value"])).toEqual(["first", "first"]);
  });
});

describe("the wait is the caller's to choose", () => {
  test("connect({ restartWaitSeconds: 0 }) fails a read at once", async () => {
    const socket = join(socketDir(), "absent.sock");
    const dt = connect({ hc: { socket }, home: scratchDir(), restartWaitSeconds: 0 });

    const error = await failure(dt.hc.server.status());

    expect(error.code).toBe("hc_unreachable");
    expect(error.message).not.toContain("waited");
  });

  test.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("%d seconds is usage", (seconds) => {
    expect(() => restartWait(seconds)).toThrow("restartWaitSeconds");
  });
});

describe("the host's control socket", () => {
  const hostAt = () => {
    const dir = socketDir();
    return { dir, host: restartingCore(join(dir, "host.sock")) };
  };

  test.each<Raw>([
    { op: "mesh-status" },
    { op: "mesh-leave", preview: true },
    { op: "mesh-revoke", preview: true },
  ])("%j is asked again after a restart", async (request) => {
    const { dir, host } = hostAt();
    const clock = throughOne(host, () => ({ result: "mesh" }));

    expect(await hostControl(() => dir, clock.restart)(request)).toBe("mesh");
    expect(host.asked).toHaveLength(2);
  });

  test.each<Raw>([
    { op: "mesh-pair" },
    { op: "mesh-leave", preview: false },
    // The host knows a preview of a revoke and of a leave; any other request would be carried out.
    { op: "mesh-pair", preview: true },
    { op: "mesh-join", preview: true },
    { op: "mesh-rename", preview: true },
  ])("%j is asked once", async (request) => {
    const { dir, host } = hostAt();
    const clock = throughOne(host, () => ({ result: "mesh" }));

    const error = await failure(hostControl(() => dir, clock.restart)(request));

    expect([error.code, host.asked.length, clock.pauses]).toEqual(["host_failed", 1, []]);
  });
});

// Root opens any socket, so there is nothing to refuse.
describe.skipIf(process.getuid?.() === 0)("a socket this process may not open", () => {
  test("fails at once, says nothing was sent, and does not say to start a server", async () => {
    const dir = socketDir();
    const core = restartingCore(join(dir, "host.sock"));
    core.up(() => ({ result: 1 }));
    chmodSync(core.path, 0o000);
    const clock = pausingClock(10_000);

    const errors = [
      await failure(hcRpc({ socket: core.path }, noConfig, clock.restart)("server.status")),
      await failure(hostControl(() => dir, clock.restart)({ op: "mesh-status" })),
    ];

    expect(errors.map(({ code }) => code)).toEqual(["hc_denied", "host_denied"]);
    for (const { kind, hint, retryable } of errors) {
      expect([kind, retryable]).toEqual(["auth", false]);
      expect(hint).toContain("nothing was sent");
      expect(hint).not.toMatch(/server start|install/);
    }
    expect([core.asked, clock.pauses]).toEqual([[], []]);
  });
});
