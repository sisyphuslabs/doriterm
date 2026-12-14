import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { RESTART_DELAY_MS, RESTART_EXIT_CODE, WIRE_VERSION } from "../src/bunshin/wire.ts";
import { realClock } from "../endpoint/clock.ts";
import { localHandlers } from "../endpoint/handlers.ts";
import type { HcOptions } from "../src/hc-socket.ts";
import { invokeRequest, line, rig, table } from "./support/endpoint-rig.ts";
import { scratchDir } from "./support/scratch.ts";

const codeOf = async (parts: ReturnType<typeof rig>, request: unknown): Promise<unknown> => {
  const { reply } = await parts.dispatch(typeof request === "string" ? request : line(request));
  return reply.ok ? "ok" : reply.error.code;
};

describe("dispatch refusals", () => {
  test("another wire version answers wire_version before any other field is read", async () => {
    const parts = rig(table({}));
    expect(await codeOf(parts, { wire: WIRE_VERSION + 1 })).toBe("wire_version");
  });

  test("a bad line or a bad field answers malformed_request", async () => {
    const parts = rig(table({ work: async () => 1 }));
    const good = invokeRequest();
    const bad = [
      "not json",
      "[1]",
      { kind: "invoke" },
      { ...good, kind: "launch" },
      { ...good, opSeq: -1 },
      { ...good, opSeq: 1.5 },
      { ...good, opId: "short" },
      { ...good, effect: "write" },
      { ...good, taskScoped: "yes" },
      { ...good, waitMs: Number.NaN },
      { ...good, requestId: "plain" },
      { kind: "result", wire: WIRE_VERSION, requestId: good.requestId },
    ];
    for (const request of bad) expect(await codeOf(parts, request)).toBe("malformed_request");
  });

  test("an op with no handler answers unsupported_capability and leaves no row", async () => {
    const parts = rig(table({}));
    const request = invokeRequest({ op: "bridge.invoke" });
    const { reply } = await parts.dispatch(line(request));
    expect(reply).toMatchObject({
      ok: false,
      error: {
        code: "unsupported_capability",
        name: "CapabilityUnavailableError",
        message: expect.stringContaining("capability unavailable: bridge.invoke"),
      },
    });
    expect(parts.store.op(request.opId)).toBeUndefined();
  });

  test("an unknown request id answers result_not_found; ping answers the worker", async () => {
    const parts = rig(table({}));
    const ask = {
      kind: "result",
      wire: WIRE_VERSION,
      requestId: invokeRequest().requestId,
      waitMs: 0,
    };
    expect(await codeOf(parts, ask)).toBe("result_not_found");
    const { reply } = await parts.dispatch(line({ kind: "ping", wire: WIRE_VERSION }));
    expect(reply).toMatchObject({ ok: true, kind: "ping", worker: { pid: 4242, machineId: "m1" } });
  });
});

describe("agent.restart (bunshin handlers-restart.ts)", () => {
  const restart = (args: unknown) => invokeRequest({ op: "agent.restart", args });

  test("answers scheduledInMs and pid, leaves 75 once the reply was sent, and is never ledgered", async () => {
    const parts = rig(table({}));
    const request = restart({ reason: "update" });
    const answer = await parts.dispatch(line(request));
    expect(answer.reply).toMatchObject({
      ok: true,
      outcome: {
        state: "terminal",
        settled: { ok: true, result: { scheduledInMs: RESTART_DELAY_MS, pid: 4242 } },
      },
    });
    expect(parts.store.op(request.opId)).toBeUndefined();
    expect(parts.time.pending()).toBe(0);
    answer.flushed?.(true);
    parts.time.advance(RESTART_DELAY_MS - 1);
    expect(parts.left).toEqual([]);
    parts.time.advance(1);
    expect(parts.left).toEqual([RESTART_EXIT_CODE]);
  });

  test("a second restart while one is pending answers restart_already_scheduled", async () => {
    const parts = rig(table({}));
    expect(await codeOf(parts, restart({}))).toBe("ok");
    const { reply } = await parts.dispatch(line(restart({})));
    expect(reply).toMatchObject({
      ok: false,
      error: {
        code: "restart_already_scheduled",
        name: "RestartInvokeError",
        message: "agent restart already scheduled",
      },
    });
  });

  test("a reply that could not be sent forgets the restart", async () => {
    const parts = rig(table({}));
    const first = restart({});
    (await parts.dispatch(line(first))).flushed?.(false);
    expect(await codeOf(parts, restart({}))).toBe("ok");
    expect(parts.left).toEqual([]);
  });

  test("args that are not an object, or a reason that is not a string, are refused as native", async () => {
    const parts = rig(table({}));
    for (const args of [undefined, [], "now", { reason: 5 }]) {
      expect(await codeOf(parts, restart(args))).toBe("restart_binary_unexecutable");
    }
  });
});

describe("the local core", () => {
  const coreSocket = async (env: Record<string, string>) => {
    const asked: HcOptions[] = [];
    const handlers = localHandlers({
      env,
      rpcOf: (options) => {
        asked.push(options);
        return () => Promise.reject(new Error("no core here"));
      },
      now: () => 0,
      recorder: { bun: process.execPath, main: "main.ts", clock: realClock },
    });
    const stat = handlers.get("fs.stat");
    for (let at = 0; at < 2; at++) {
      const said = await (stat?.({ path: "/" }) ?? Promise.resolve()).then(
        () => "resolved",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(said).toBe("no core here");
    }
    return asked;
  };

  test("is the core hc names in HC_TERMINAL_SOCKET, built once on the first op", async () => {
    const socket = join(scratchDir(), "core.sock");
    expect(await coreSocket({ HC_TERMINAL_SOCKET: socket })).toEqual([{ socket }]);
  });

  test("is hc's default core when HC_TERMINAL_SOCKET is unset or empty", async () => {
    expect(await coreSocket({})).toEqual([{}]);
    expect(await coreSocket({ HC_TERMINAL_SOCKET: "" })).toEqual([{}]);
  });
});
