import { afterEach, describe, expect, jest, test } from "bun:test";
import { join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import { hostControl } from "../src/host.ts";
import { parseJson, rawOf } from "../src/json.ts";
import { hcRpc } from "../src/rpc.ts";
import { openLines, wireLine } from "../src/lines.ts";
import { fakePeer, noConfig, replyLine, type PeerSocket } from "./support/fake-peer.ts";
import { scratchDir, socketDir } from "./support/scratch.ts";

const outcome = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    (value) => ({ value }),
    (error: unknown) =>
      error instanceof DoritermError
        ? { kind: error.code, hint: error.hint, message: error.message }
        : { thrown: String(error) },
  );

const reply = (result: unknown): string => replyLine({ jsonrpc: "2.0", id: 1, result });

afterEach(() => {
  jest.useRealTimers();
});

describe("a socket nobody answers on", () => {
  test("fails at once, names its own peer, and leaves no reply timer behind", async () => {
    const dir = scratchDir();
    jest.useFakeTimers();

    const hc = await outcome(
      hcRpc({ socket: join(dir, "absent.sock") }, noConfig)("server.status"),
    );
    const host = await outcome(hostControl(() => dir)({ op: "mesh-status" }));

    expect(hc).toMatchObject({
      kind: "hc_unreachable",
      message: expect.stringContaining("hc core"),
    });
    expect(host).toMatchObject({ kind: "host_unreachable" });
    expect(JSON.stringify(host)).not.toContain("hc core");
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("an aborted call", () => {
  test("hangs up on the core and rejects with the signal's reason", async () => {
    const peer = fakePeer(() => undefined);
    const controller = new AbortController();
    const reason = new Error("nobody listens any more");
    const call = hcRpc({ socket: peer.path }, noConfig)("machine.exec", {}, controller.signal);
    const failed = call.catch((error: unknown) => error);
    await peer.request;
    controller.abort(reason);

    expect(await failed).toBe(reason);
    await peer.closed;
  });

  test("aborted while its socket opens, sends nothing and rejects once", async () => {
    const asked: string[] = [];
    const peer = fakePeer((_socket, line) => asked.push(line));
    const controller = new AbortController();
    const reason = new Error("gone already");
    const call = hcRpc({ socket: peer.path }, noConfig)("machine.exec", {}, controller.signal);
    controller.abort(reason);

    expect(await call.catch((error: unknown) => error)).toBe(reason);
    await peer.closed;
    expect(asked).toEqual([]);
  });
});

describe("reading a reply", () => {
  test("a line split across chunks, even inside a character, arrives whole", async () => {
    const bytes = new TextEncoder().encode(reply("한글🎉"));
    const cut = bytes.indexOf(0xed) + 1;
    const first = Buffer.concat([
      Buffer.from(replyLine({ method: "event" })),
      bytes.subarray(0, cut),
    ]);
    const held = Promise.withResolvers<PeerSocket>();
    const peer = fakePeer((socket) => {
      socket.write(first);
      held.resolve(socket);
    });
    const lines: unknown[] = [];
    const ended = Promise.withResolvers<void>();
    const line = await openLines(
      peer.path,
      (value) => {
        lines.push(value);
        if (lines.length === 1) void held.promise.then((socket) => socket.end(bytes.subarray(cut)));
      },
      () => ended.resolve(),
    );
    line.send(wireLine({}));
    await ended.promise;

    expect(lines).toEqual([{ method: "event" }, { jsonrpc: "2.0", id: 1, result: "한글🎉" }]);
    line.close();
    peer.stop();
  });

  test("an error that is not an object, or a reply with neither field, is bad_reply", async () => {
    const answers = [
      { jsonrpc: "2.0", id: 1, error: "boom" },
      { jsonrpc: "2.0", id: 1 },
    ];
    const kinds: unknown[] = [];
    for (const answer of answers) {
      const peer = fakePeer((socket) => socket.write(replyLine(answer)));
      kinds.push(await outcome(hcRpc({ socket: peer.path }, noConfig)("server.status")));
      peer.stop();
    }

    expect(kinds).toEqual([
      expect.objectContaining({ kind: "bad_reply" }),
      expect.objectContaining({ kind: "bad_reply" }),
    ]);
  });

  test("a notification and the reply in one chunk give the reply", async () => {
    const peer = fakePeer((socket) => {
      socket.write(`${replyLine({ jsonrpc: "2.0", method: "event", params: {} })}${reply(7)}`);
    });

    expect(await hcRpc({ socket: peer.path }, noConfig)("server.status")).toBe(7);
    peer.stop();
  });

  test("a last reply without a newline before the peer closes is kept", async () => {
    const peer = fakePeer((socket) => socket.end(reply("ok").trimEnd()));

    expect(await hcRpc({ socket: peer.path }, noConfig)("server.status")).toBe("ok");
    peer.stop();
  });

  test("a peer that closes before replying is hc_failed", async () => {
    const peer = fakePeer((socket) => socket.end());

    expect(await outcome(hcRpc({ socket: peer.path }, noConfig)("server.status"))).toMatchObject({
      kind: "hc_failed",
    });
    peer.stop();
  });

  test("the core's error reaches the caller under its kind, message and hint", async () => {
    const peer = fakePeer((socket) =>
      socket.write(
        replyLine({
          jsonrpc: "2.0",
          id: 1,
          error: {
            code: -32000,
            message: "no terminal t9",
            data: { kind: "not_found", hint: "hc ls" },
          },
        }),
      ),
    );

    expect(await outcome(hcRpc({ socket: peer.path }, noConfig)("terminal.get"))).toEqual({
      kind: "not_found",
      hint: "hc ls",
      message: "hc terminal.get: no terminal t9",
    });
    peer.stop();
  });
});

describe("what a request carries", () => {
  test("the params as they were at the call; a later change to the caller's object is not sent", async () => {
    const sent: string[] = [];
    const peer = fakePeer((socket, line) => {
      sent.push(String(rawOf(rawOf(parseJson(line))["params"])["terminal"]));
      socket.end(reply(null));
    });
    const rpc = hcRpc({ socket: peer.path }, noConfig);
    const params: Record<string, unknown> = { terminal: "t1" };

    const calls = ["t1", "t2", "t3"].map((terminal) => {
      params["terminal"] = terminal;
      return rpc("terminal.read", params);
    });
    params["terminal"] = "changed";
    await Promise.all(calls);

    expect(sent.toSorted((a, b) => a.localeCompare(b))).toEqual(["t1", "t2", "t3"]);
    peer.stop();
  });
});

describe("a core that does not answer in time", () => {
  test("times out at the call's timeout plus a margin, closes the socket and keeps no timer", async () => {
    const peer = fakePeer(() => undefined);
    jest.useFakeTimers();
    const call = outcome(hcRpc({ socket: peer.path }, noConfig)("terminal.wait", { timeout: 1 }));
    await peer.request;

    jest.advanceTimersByTime(60_999);
    expect(jest.getTimerCount()).toBe(1);
    jest.advanceTimersByTime(1);

    expect(await call).toMatchObject({ kind: "hc_timeout" });
    await peer.closed;
    expect(jest.getTimerCount()).toBe(0);
    peer.stop();
  });

  test("a reply after the timeout changes nothing", async () => {
    const late = Promise.withResolvers<() => void>();
    const peer = fakePeer((socket) => late.resolve(() => socket.write(reply("late"))));
    jest.useFakeTimers();
    const call = outcome(hcRpc({ socket: peer.path }, noConfig)("terminal.wait", { timeout: 0 }));
    const send = await late.promise;

    jest.advanceTimersByTime(60_000);
    const first = await call;
    send();
    await peer.closed;

    expect(first).toMatchObject({ kind: "hc_timeout" });
    expect(await call).toBe(first);
    peer.stop();
  });

  test("a timeout too large for a timer waits instead of failing at once", async () => {
    const peer = fakePeer(() => undefined);
    jest.useFakeTimers();
    const call = outcome(hcRpc({ socket: peer.path }, noConfig)("terminal.wait", { timeout: 1e7 }));
    await peer.request;

    jest.advanceTimersByTime(24 * 60 * 60 * 1000);

    expect(jest.getTimerCount()).toBe(1);
    peer.stop();
    expect(await call).toMatchObject({ kind: "hc_failed" });
  });
});

describe("a request larger than the socket buffer", () => {
  test("reaches the core whole", async () => {
    const dir = socketDir();
    const decoder = new TextDecoder();
    const server = Bun.listen<{ text: string }>({
      unix: join(dir, "c.sock"),
      socket: {
        open: (socket) => {
          socket.data = { text: "" };
        },
        data: (socket, chunk) => {
          socket.data.text += decoder.decode(chunk, { stream: true });
          if (!socket.data.text.endsWith("\n")) return;
          const payload = String(rawOf(rawOf(parseJson(socket.data.text))["params"])["input"]);
          socket.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, result: payload.length })}\n`);
        },
      },
    });
    try {
      const input = "x".repeat(8 * 1024 * 1024);

      const received = await hcRpc({ socket: join(dir, "c.sock") }, noConfig)("machine.exec", {
        input,
      });

      expect(received).toBe(input.length);
    } finally {
      server.stop(true);
    }
  });
});
