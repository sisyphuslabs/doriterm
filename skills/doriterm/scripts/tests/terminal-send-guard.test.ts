import { describe, expect, test } from "bun:test";
import { DoritermError, hasCode, isKind } from "../src/errors.ts";
import { coreError } from "../src/errors.ts";
import { replyError, type Rpc } from "../src/rpc.ts";
import { terminalHandle, type SendOptions } from "../src/terminal-handle.ts";
import { fakeCore, type FakeTerminal } from "./support/fake-core.ts";

const LANE = { lane: "relay-fix", "dori.task": "T-7" };

const lanes = (
  answers: Parameters<typeof fakeCore>[0]["answers"] = {},
  terminal: Partial<FakeTerminal> = {},
) =>
  fakeCore({
    terminals: [{ address: "build/t7", name: "relay-fix", labels: LANE, pid: 4100, ...terminal }],
    answers,
  });

type Status = NonNullable<FakeTerminal["status"]>;

const sends = (core: ReturnType<typeof lanes>) =>
  core.calls().filter((call) => call.method === "terminal.send");

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("a send that expects an occupant", () => {
  test.each<{ why: string; expect: NonNullable<SendOptions["expect"]> }>([
    { why: "another name", expect: { name: "web-fix" } },
    { why: "a label that differs", expect: { labels: { "dori.task": "T-8" } } },
    { why: "a label it lacks", expect: { labels: { "dori.attempt": "2" } } },
    { why: "another program (pid)", expect: { pid: 4200 } },
  ])("$why is occupant_mismatch and nothing is typed", async ({ expect: expected }) => {
    const core = lanes();

    const failure = await failureOf(
      terminalHandle(core.rpc, "build/t7").send("next task", { expect: expected }),
    );

    expect(hasCode(failure, "occupant_mismatch")).toBe(true);
    expect(isKind(failure, "wrong_state")).toBe(true);
    expect(sends(core)).toHaveLength(0);
  });

  test("the occupant it expects receives the send", async () => {
    const core = lanes();

    const outcome = await terminalHandle(core.rpc, "build/t7").send("next task", {
      expect: { name: "relay-fix", labels: LANE, pid: 4100 },
    });

    expect(outcome).toMatchObject({ started: true, duplicate: false });
    expect(sends(core)).toHaveLength(1);
  });

  test("an expectation key it does not know is usage, before the core is asked", async () => {
    const core = lanes();
    const term = terminalHandle(core.rpc, "build/t7");

    // A key absent from the type, the way a caller outside TypeScript passes it.
    const failure = await failureOf(
      Promise.resolve().then(() =>
        Reflect.apply(Reflect.get(term, "send"), term, ["x", { expect: { session: "abc" } }]),
      ),
    );

    expect(isKind(failure, "usage")).toBe(true);
    expect(core.calls()).toHaveLength(0);
  });
});

describe("a keyed send", () => {
  test("is typed once; the same key again is a duplicate that types nothing", async () => {
    const core = lanes();
    const term = terminalHandle(core.rpc, "build/t7");

    const first = await term.send("do T-7", { key: "T-7.1" });
    const again = await term.send("do T-7", { key: "T-7.1" });

    expect([first.duplicate, again.duplicate]).toEqual([false, true]);
    expect(sends(core)).toHaveLength(1);
  });

  test("senders racing with one key type it once; the others are duplicates", async () => {
    const core = lanes();
    const send = () => terminalHandle(core.rpc, "build/t7").send("do T-7", { key: "T-7.1" });

    const outcomes = await Promise.all([send(), send(), send()]);

    expect(outcomes.filter((outcome) => !outcome.duplicate)).toHaveLength(1);
    expect(sends(core)).toHaveLength(1);
  });

  test.each<{ why: string; status: Status; ready: Status; options: SendOptions }>([
    { why: "blocked", status: "blocked", ready: "idle", options: {} },
    { why: "status_mismatch", status: "idle", ready: "working", options: { ifStatus: "working" } },
  ])("the core refused as $why leaves its key free for the retry", async (row) => {
    const core = lanes({}, { status: row.status });
    const term = terminalHandle(core.rpc, "build/t7");
    const options = { ...row.options, key: "T-7.1" };

    const refused = await failureOf(term.send("do T-7", options));
    core.report("build/t7", row.ready);
    const retry = await term.send("do T-7", options);

    expect(hasCode(refused, row.why)).toBe(true);
    expect(retry).toMatchObject({ started: true, duplicate: false });
  });

  test.each(["hc_unreachable", "hc_denied"] as const)(
    "a send that never reached the core (%s) leaves its key free for the retry",
    async (code) => {
      const core = lanes();
      let away = true;
      const rpc: Rpc = async (method, params) => {
        if (method === "terminal.send" && away) throw new DoritermError(code, "not sent", "again");
        return core.rpc(method, params);
      };
      const term = terminalHandle(rpc, "build/t7");

      expect(hasCode(await failureOf(term.send("do T-7", { key: "T-7.1" })), code)).toBe(true);
      away = false;

      expect(await term.send("do T-7", { key: "T-7.1" })).toMatchObject({ duplicate: false });
      expect(sends(core)).toHaveLength(1);
    },
  );

  test("a send with an argument the core does not take leaves its key free for the corrected one", async () => {
    const core = lanes();
    let refusals = 1;
    const rpc: Rpc = async (method, params) => {
      if (method === "terminal.send" && refusals-- > 0)
        throw coreError("invalid_params", "unknown variant");
      return core.rpc(method, params);
    };
    const send = () => terminalHandle(rpc, "build/t7").send("do T-7", { key: "T-7.1" });

    expect(hasCode(await failureOf(send()), "invalid_params")).toBe(true);
    expect(await send()).toMatchObject({ started: true, duplicate: false });
  });

  test("a send to a program that is still starting is busy, and is typed when it is sent again", async () => {
    const core = lanes();
    // hc 0.1.23's answer while the first output of a new terminal has not settled.
    const starting = {
      message: "t7 is still starting: its output has not settled",
      data: { kind: "unavailable", hint: "nothing was typed; check hc read t7, then retry" },
    };
    let refusals = 1;
    const rpc: Rpc = async (method, params) => {
      if (method === "terminal.send" && refusals-- > 0) throw replyError(method, starting);
      return core.rpc(method, params);
    };
    const send = () => terminalHandle(rpc, "build/t7").send("do T-7", { key: "T-7.1" });

    expect(await failureOf(send())).toMatchObject({ kind: "busy", code: "still_starting" });
    expect(await send()).toMatchObject({ started: true, duplicate: false });
    expect(sends(core)).toHaveLength(1);
  });

  test("a refusal is told also when its key cannot be freed", async () => {
    const core = lanes({}, { status: "blocked" });
    let labels = 0;
    const rpc: Rpc = async (method, params) => {
      if (method === "terminal.label" && ++labels === 2) throw coreError("unavailable", "gone");
      return core.rpc(method, params);
    };

    const refused = await failureOf(
      terminalHandle(rpc, "build/t7").send("do T-7", { key: "T-7.1" }),
    );

    expect([labels, hasCode(refused, "blocked")]).toEqual([2, true]);
  });

  test("a sender that lost the race to a refused one does not hold the key", async () => {
    const core = lanes({}, { status: "blocked" });
    const send = () => terminalHandle(core.rpc, "build/t7").send("do T-7", { key: "T-7.1" });

    await Promise.allSettled([send(), send()]);
    core.report("build/t7", "idle");

    expect(await send()).toMatchObject({ started: true, duplicate: false });
  });

  test("a key an older SDK marked is still taken", async () => {
    const core = lanes({}, { labels: { "dori.sent.T-7.1": "1" } });

    const again = await terminalHandle(core.rpc, "build/t7").send("do T-7", { key: "T-7.1" });

    expect(again.duplicate).toBe(true);
    expect(sends(core)).toHaveLength(0);
  });

  test("another key is typed", async () => {
    const core = lanes();
    const term = terminalHandle(core.rpc, "build/t7");

    await term.send("do T-7", { key: "T-7.1" });
    await term.send("do T-7 again", { key: "T-7.2" });

    expect(sends(core).map((call) => call.params["text"])).toEqual(["do T-7", "do T-7 again"]);
  });

  test("a send whose outcome was lost keeps its key, so a retry is read back, not resent", async () => {
    let lost = true;
    const core = lanes({
      "terminal.send": () => {
        if (lost) {
          lost = false;
          throw coreError("unavailable", "the link dropped before the reply");
        }
        return { started: true, turn: 2 };
      },
    });
    const term = terminalHandle(core.rpc, "build/t7");

    expect(await failureOf(term.send("do T-7", { key: "T-7.1" }))).toBeInstanceOf(DoritermError);
    const retry = await term.send("do T-7", { key: "T-7.1" });

    expect(retry.duplicate).toBe(true);
    expect(sends(core)).toHaveLength(1);
  });

  test.each(["", "has space", "x".repeat(65), "a/b"])(
    "the key %p is usage, before the core is asked",
    async (key) => {
      const core = lanes();

      const failure = await failureOf(terminalHandle(core.rpc, "build/t7").send("x", { key }));

      expect(isKind(failure, "usage")).toBe(true);
      expect(core.calls()).toHaveLength(0);
    },
  );
});
