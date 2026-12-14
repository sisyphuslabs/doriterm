import { afterEach, describe, expect, jest, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import type { HcWhere } from "../src/hc-socket.ts";
import { parseJson, rawOf } from "../src/json.ts";
import { hcRpc } from "../src/rpc.ts";
import { fakePeer, noConfig, replyLine } from "./support/fake-peer.ts";

const CONFIG = "/home/me/.config/herdr-core/config.toml";

const withConfig = (source: string): HcWhere => ({
  ...noConfig,
  home: "/home/me",
  read: (path) => (path === CONFIG ? source : undefined),
});

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

const budgetOf = async (where: HcWhere, method: string, params: Record<string, unknown>) => {
  const peer = fakePeer(() => undefined);
  jest.useFakeTimers();
  const call = kindOf(hcRpc({ socket: peer.path }, where)(method, params));
  const sent = rawOf(parseJson(await peer.request))["params"];
  let ms = 0;
  while (jest.getTimerCount() > 0) {
    jest.advanceTimersByTime(1000);
    ms += 1000;
  }
  const outcome = await call;
  peer.stop();
  return { ms, outcome, sent };
};

afterEach(() => {
  jest.useRealTimers();
});

describe("the reply budget for each kind of call", () => {
  test("an exec keeps hc's 60 s default even when wait_timeout is 0", async () => {
    expect(
      await budgetOf(withConfig("wait_timeout = 0"), "machine.exec", { argv: ["true"] }),
    ).toEqual({ ms: 120_000, outcome: "hc_timeout", sent: { argv: ["true"] } });
  });

  test("an exec timeout above hc's 600 s cap waits only as long as hc runs it", async () => {
    expect((await budgetOf(noConfig, "machine.exec", { timeout: 5000 })).ms).toBe(660_000);
  });

  test("a wait waits at least 180 s, or the config's wait_timeout when that is longer", async () => {
    expect((await budgetOf(withConfig("wait_timeout = 10"), "terminal.wait", {})).ms).toBe(240_000);
    expect(
      (await budgetOf(withConfig("wait_timeout = 600"), "terminal.send", { wait: true })).ms,
    ).toBe(660_000);
    expect((await budgetOf(withConfig("wait_timeout = 600"), "terminal.send", {})).ms).toBe(
      240_000,
    );
  });

  test("a timeout that is not a finite number is neither sent nor used", async () => {
    expect(
      await budgetOf(noConfig, "terminal.wait", { terminal: "t1", timeout: Number.NaN }),
    ).toEqual({ ms: 240_000, outcome: "hc_timeout", sent: { terminal: "t1" } });
  });

  test("a negative timeout counts as 0, as hc reads it, and is sent as given", async () => {
    expect(await budgetOf(noConfig, "terminal.wait", { timeout: -100 })).toEqual({
      ms: 60_000,
      outcome: "hc_timeout",
      sent: { timeout: -100 },
    });
  });

  test("a timeout that is not a number reaches hc unchanged, for hc to refuse", async () => {
    const { sent, ms } = await budgetOf(noConfig, "terminal.wait", {
      terminal: "t1",
      timeout: "30",
    });

    expect(sent).toEqual({ terminal: "t1", timeout: "30" });
    expect(ms).toBe(240_000);
  });
});

describe("reading the config only when a call needs it", () => {
  test("a broken config does not stop a call that has its socket and does not wait", async () => {
    const peer = fakePeer((socket) =>
      socket.write(replyLine({ jsonrpc: "2.0", id: 1, result: 1 })),
    );
    const unreadable: HcWhere = {
      ...noConfig,
      read: () => {
        throw new Error("EISDIR: illegal operation on a directory");
      },
    };

    expect(await hcRpc({ socket: peer.path }, unreadable)("server.status")).toBe(1);
    expect(await kindOf(hcRpc({ socket: peer.path }, unreadable)("terminal.wait"))).toBe(
      "hc_config",
    );
    peer.stop();
  });
});
