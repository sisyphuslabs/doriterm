import { describe, expect, test } from "bun:test";
import { FrameKind, readCredit, RPC_CHANNEL } from "@doriface/protocol";
import { HcConnection } from "./connection.ts";
import type { ByteLink } from "./link.ts";
import { FakeCore } from "./testing/fake-core.ts";
import { ATTACH_REPLY, HELLO_REPLY_LINE, LIST_EMPTY_REPLY, STATUS_REPLY, withId } from "./testing/fixtures.ts";
import { MAX_COALESCED_RPC_BYTES } from "./write-batch.ts";

class CountingLink implements ByteLink {
  readonly writes: Uint8Array[] = [];
  readonly #inner: ByteLink;

  constructor(inner: ByteLink) {
    this.#inner = inner;
  }

  send(bytes: Uint8Array): void {
    this.writes.push(bytes.slice());
    this.#inner.send(bytes);
  }

  onData(listener: (bytes: Uint8Array) => void) {
    return this.#inner.onData(listener);
  }

  onClose(listener: (error: Error | undefined) => void) {
    return this.#inner.onClose(listener);
  }

  close(): void {
    this.#inner.close();
  }
}

async function openCounting(): Promise<{
  readonly core: FakeCore;
  readonly link: CountingLink;
  readonly connection: HcConnection;
}> {
  const core = new FakeCore();
  const link = new CountingLink(core.client);
  const opening = HcConnection.open(link);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  link.writes.length = 0;
  return { core, link, connection };
}

describe("Wire microtask RPC coalescing", () => {
  test("one draw returns four credits in one write and input immediately follows them in order", async () => {
    const { core, link, connection } = await openCounting();
    const attaching = connection.attach({ terminal: "t1", cols: 80, rows: 24 }, { autoCredit: false });
    const req = await core.waitRequest("terminal.attach");
    core.pushFrame(RPC_CHANNEL, FrameKind.Data, withId(ATTACH_REPLY, Number(req.id)));
    const stream = await attaching;
    const output = Promise.withResolvers<void>();
    stream.onData(() => output.resolve());
    core.pushFrame(stream.channel, FrameKind.Data, "12345678");
    await output.promise;
    link.writes.length = 0;
    for (let i = 0; i < 4; i++) stream.consumed(1);
    await Promise.resolve();
    expect(link.writes).toHaveLength(1);
    for (let i = 0; i < 4; i++) stream.consumed(1);
    expect(stream.write("x")).toBe(true);
    expect(link.writes).toHaveLength(2);
    await core.waitFrame((frame) => frame.channel === stream.channel && frame.kind === FrameKind.Data);
    const frames = core.frames.filter((frame) => frame.channel === stream.channel);
    expect(frames.map((frame) => frame.kind)).toEqual([
      ...Array.from({ length: 8 }, () => FrameKind.Credit),
      FrameKind.Data,
    ]);
    expect(frames.slice(0, 8).map((frame) => readCredit(frame.payload))).toEqual(Array.from({ length: 8 }, () => 1));
    expect(link.writes).toHaveLength(2);
    connection.close();
  });

  test("packs concurrent synchronous RPC calls into one link write in exact order", async () => {
    const { core, link, connection } = await openCounting();
    const calls = Array.from({ length: 12 }, (_, index) =>
      index % 2 === 0 ? connection.call("server.status") : connection.call("terminal.list"),
    );

    // Flush microtask without any timer wait.
    await Promise.resolve();
    expect(link.writes).toHaveLength(1);

    await core.waitFrame(() => core.requests().length === 12);
    const requests = core.requests();
    expect(requests.map((req) => req.method)).toEqual(
      Array.from({ length: 12 }, (_, index) => (index % 2 === 0 ? "server.status" : "terminal.list")),
    );

    for (const request of requests) {
      const reply = request.method === "server.status" ? STATUS_REPLY : LIST_EMPTY_REPLY;
      core.pushFrame(RPC_CHANNEL, FrameKind.Data, withId(reply, Number(request.id)));
    }
    const results = await Promise.all(calls);
    expect(results).toHaveLength(12);
    connection.close();
  });

  test("splits coalesced RPC batches at MAX_COALESCED_RPC_BYTES without losing frames", async () => {
    const { core, link, connection } = await openCounting();
    const bigText = "a".repeat(25_000);
    // 4 calls x ~25 KB = ~100 KB > MAX_COALESCED_RPC_BYTES (65 519): must split into 2 link writes.
    const calls = Array.from({ length: 4 }, (_, index) =>
      connection.call("terminal.send", { terminal: `t${index}`, text: bigText }),
    );
    await Promise.resolve();
    expect(link.writes).toHaveLength(2);
    expect(link.writes.every((write) => write.byteLength <= MAX_COALESCED_RPC_BYTES)).toBe(true);

    await core.waitFrame(() => core.requests().length === 4);
    expect(core.requests().map((req) => (req.params as { terminal?: string }).terminal)).toEqual([
      "t0",
      "t1",
      "t2",
      "t3",
    ]);
    for (const request of core.requests()) {
      core.pushFrame(RPC_CHANNEL, FrameKind.Data, `{"id":${request.id},"jsonrpc":"2.0","result":{}}`);
    }
    await Promise.all(calls);
    connection.close();
  });

  test("preserves exact FIFO ordering when sendBytes follows queued RPC calls synchronously", async () => {
    const { core, link, connection } = await openCounting();
    const status = connection.call("server.status");
    // raw.send() goes through sendBytes() synchronously in the same turn.
    connection.raw.send(4, FrameKind.Focus, Uint8Array.of(1));
    await Promise.resolve();

    // Both frames combined into a single write, with the RPC request strictly before channel 4's frame.
    expect(link.writes).toHaveLength(1);
    await core.waitFrame((frame) => frame.channel === 4);
    expect(core.frames.map((frame) => frame.channel)).toEqual([RPC_CHANNEL, 4]);

    const request = await core.waitRequest("server.status");
    core.pushFrame(RPC_CHANNEL, FrameKind.Data, withId(STATUS_REPLY, Number(request.id)));
    await status;
    connection.close();
  });

  test("drops queued RPC frames cleanly if closed before the microtask flushes", async () => {
    const { link, connection } = await openCounting();
    const pending = connection.call("server.status");
    connection.close();
    await expect(pending).rejects.toThrow();
    await Promise.resolve();
    expect(link.writes).toHaveLength(0);
  });

  test("interactive keystrokes, Korean IME, Vim escapes, and Ctrl-C send synchronously at 0 ms without microtask delay", async () => {
    const { core, link, connection } = await openCounting();
    const attaching = connection.attach({ terminal: "t1", cols: 80, rows: 24 });
    const req = await core.waitRequest("terminal.attach");
    core.pushFrame(RPC_CHANNEL, FrameKind.Data, withId(ATTACH_REPLY, Number(req.id)));
    const stream = await attaching;
    link.writes.length = 0;

    for (const input of ["x", "한글", "\x1b:wq\r", "\x03"]) {
      const before = link.writes.length;
      expect(stream.write(input)).toBe(true);
      // Synchronous: written to link before returning, 0 microtasks / 0 ms delay.
      expect(link.writes.length).toBe(before + 1);
    }
    connection.close();
  });
});
