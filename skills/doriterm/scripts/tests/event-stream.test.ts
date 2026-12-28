import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { getEventListeners } from "node:events";
import { DoritermError } from "../src/errors.ts";
import { hcEvents, type HcEvent } from "../src/events.ts";
import { parseJson, rawOf } from "../src/json.ts";
import { fakePeer, noConfig, replyLine, type PeerSocket } from "./support/fake-peer.ts";
import { scratchDir } from "./support/scratch.ts";

const SNAPSHOT = { channel: null, seq: 4, terminals: [] };

const failure = (work: Promise<unknown>): Promise<string> =>
  work.then(
    (value) => `resolved ${JSON.stringify(value)}`,
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

const subscribed = (then: (socket: PeerSocket) => void) =>
  fakePeer((socket) => {
    socket.write(replyLine({ jsonrpc: "2.0", id: 1, result: SNAPSHOT }));
    then(socket);
  });

const notify = (method: string, params: unknown): string =>
  replyLine({ jsonrpc: "2.0", method, params });

describe("the event stream", () => {
  test("terminal read failure releases the caller's abort listener", async () => {
    const controller = new AbortController();
    const stream = hcEvents({}, { socket: join(scratchDir(), "absent.sock") }, noConfig, {
      signal: controller.signal,
    });
    expect(await failure(stream.next())).toBe("hc_unreachable");
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
  });

  test("await using closes the socket and settles a pending read when the body throws", async () => {
    const peer = subscribed(() => undefined);
    const stream = hcEvents({}, { socket: peer.path }, noConfig);
    await stream.next();
    const waiting = stream.next();
    const bodyFailure = new Error("body failed");
    const run = async () => {
      await using owned = stream;
      void owned;
      throw bodyFailure;
    };

    const caught = await run().catch((error: unknown) => error);
    expect(caught).toBe(bodyFailure);
    expect(await waiting).toEqual({ done: true, value: undefined });
    await peer.closed;
    await stream[Symbol.asyncDispose]();
    peer.stop();
  });

  test("yields the snapshot first, then each kind tagged, and skips heartbeats", async () => {
    const peer = subscribed((socket) =>
      socket.write(
        [
          notify("event", { seq: 5, kind: "created" }),
          notify("heartbeat", { seq: 5 }),
          notify("missed", { seq: 9, terminals: [] }),
          notify("resynced", { seq: 9 }),
        ].join(""),
      ),
    );
    const stream = hcEvents({ childrenOf: "t3" }, { socket: peer.path }, noConfig);

    const seen: HcEvent[] = [];
    for await (const event of stream) {
      seen.push(event);
      if (seen.length === 5) break;
    }

    expect(seen).toEqual([
      { kind: "snapshot", value: SNAPSHOT },
      { kind: "event", value: { seq: 5, kind: "created" } },
      { kind: "missed", value: { reason: "the core dropped events" } },
      { kind: "snapshot", value: { seq: 9, terminals: [] } },
      { kind: "notification", method: "resynced", value: { seq: 9 } },
    ]);
    expect(rawOf(parseJson(await peer.request))["params"]).toEqual({ children_of: "t3" });
    await peer.closed;
    peer.stop();
  });

  test("return() while next() waits closes the socket at once and ends the wait", async () => {
    const peer = subscribed(() => undefined);
    const stream = hcEvents({}, { socket: peer.path }, noConfig);
    await stream.next();
    const waiting = stream.next();

    await stream.return?.();

    expect(await waiting).toEqual({ done: true, value: undefined });
    await peer.closed;
    expect(await stream.next()).toEqual({ done: true, value: undefined });
    peer.stop();
  });

  test("a stream never read opens no socket", async () => {
    const peer = subscribed(() => undefined);
    const stream = hcEvents({}, { socket: peer.path }, noConfig);

    await stream.return?.();

    expect(await stream.next()).toEqual({ done: true, value: undefined });
    expect(peer.connections()).toBe(0);
    peer.stop();
  });

  test("a refused subscription rejects with the core's kind and closes the socket", async () => {
    const peer = fakePeer((socket) =>
      socket.write(
        replyLine({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32000, message: "not_found", data: { kind: "not_found" } },
        }),
      ),
    );
    const stream = hcEvents({ terminal: "t404" }, { socket: peer.path }, noConfig);

    expect(await failure(stream.next())).toBe("not_found");
    await peer.closed;
    peer.stop();
  });

  test("a stream the core ends is hc_stream_lost after what it already sent", async () => {
    const peer = subscribed((socket) => socket.end(notify("event", { seq: 5 })));
    const stream = hcEvents({}, { socket: peer.path }, noConfig);

    const first = await stream.next();
    const second = await stream.next();

    expect([first.value?.kind, second.value?.kind]).toEqual(["snapshot", "event"]);
    expect(await failure(stream.next())).toBe("hc_stream_lost");
    expect(await stream.next()).toEqual({ done: true, value: undefined });
    peer.stop();
  });

  test("no core on the socket is hc_unreachable", async () => {
    const stream = hcEvents({}, { socket: join(scratchDir(), "absent.sock") }, noConfig);

    expect(await failure(stream.next())).toBe("hc_unreachable");
  });
});
