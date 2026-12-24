import { describe, expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import { hcEvents } from "../src/events.ts";
import { fakePeer, noConfig, replyLine, virtualTimers } from "./support/fake-peer.ts";

const SNAPSHOT = { channel: null, seq: 4, terminals: [] };
const snapshotLine = replyLine({ jsonrpc: "2.0", id: 1, result: SNAPSHOT });
const notify = (method: string, params: unknown): string =>
  replyLine({ jsonrpc: "2.0", method, params });

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    (value) => `resolved ${JSON.stringify(value)}`,
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

describe("a consumer that falls behind", () => {
  test("drops the backlog, hears one missed, and resumes from a fresh snapshot", async () => {
    const flood = Array.from({ length: 6 }, (_, seq) => notify("event", { seq })).join("");
    let connection = 0;
    const peer = fakePeer((socket) => {
      connection += 1;
      socket.write(connection === 1 ? `${snapshotLine}${flood}` : snapshotLine);
    });
    const stream = hcEvents({}, { socket: peer.path }, noConfig, { queueCap: 3 });

    const first = await stream.next();
    // However the flood is split into chunks, nobody reads while it arrives: the stream falls
    // behind and hangs up, which the peer sees as the first connection closing.
    await peer.closed;
    const after = [await stream.next(), await stream.next()];

    expect([first, ...after].map((next) => next.value)).toEqual([
      { kind: "snapshot", value: SNAPSHOT },
      { kind: "missed", value: { reason: "the consumer fell behind" } },
      { kind: "snapshot", value: SNAPSHOT },
    ]);
    expect(peer.connections()).toBe(2);
    await stream.return?.();
    peer.stop();
  });
});

describe("a core that goes quiet", () => {
  test("no snapshot within its budget is hc_stream_lost, with the socket closed and no timer", async () => {
    const clock = virtualTimers();
    const peer = fakePeer(() => undefined);
    const stream = hcEvents({}, { socket: peer.path }, noConfig, {
      schedule: clock.schedule,
      snapshotMs: 5,
    });
    const first = kindOf(stream.next());
    await peer.request;

    expect(clock.live().map((timer) => timer.ms)).toEqual([5]);
    clock.fire();
    clock.fire();

    expect(await first).toBe("hc_stream_lost");
    await peer.closed;
    expect(clock.live()).toEqual([]);
    peer.stop();
  });

  test("lines before the snapshot leave its budget armed, and a second answer is bad_reply", async () => {
    const clock = virtualTimers();
    const said = Promise.withResolvers<(line: string) => void>();
    const peer = fakePeer((socket) => {
      socket.write(notify("heartbeat", { seq: 1 }));
      said.resolve((line) => socket.write(line));
    });
    const stream = hcEvents({}, { socket: peer.path }, noConfig, {
      schedule: clock.schedule,
      snapshotMs: 5,
    });
    const first = stream.next();
    const send = await said.promise;
    send(notify("heartbeat", { seq: 2 }) + snapshotLine);

    expect((await first).value?.kind).toBe("snapshot");
    expect(clock.started()).toBe(2);
    send(snapshotLine);

    expect(await kindOf(stream.next())).toBe("bad_reply");
    peer.stop();
  });

  test("an event before the snapshot is bad_reply; a heartbeat before it is not", async () => {
    const early = fakePeer((socket) =>
      socket.write(
        `${notify("heartbeat", { seq: 1 })}${notify("event", { seq: 2 })}${snapshotLine}`,
      ),
    );
    const stream = hcEvents({}, { socket: early.path }, noConfig);

    expect(await kindOf(stream.next())).toBe("bad_reply");
    await early.closed;
    early.stop();
  });

  test("every line re-arms the silence watchdog; when it fires the stream is lost", async () => {
    const clock = virtualTimers();
    const peer = fakePeer((socket) =>
      socket.write(`${snapshotLine}${notify("heartbeat", { seq: 4 })}${notify("event", {})}`),
    );
    const stream = hcEvents({}, { socket: peer.path }, noConfig, { schedule: clock.schedule });
    await stream.next();
    await stream.next();

    expect(clock.live().map((timer) => timer.ms)).toEqual([45_000]);
    expect(clock.started()).toBe(4);
    const waiting = kindOf(stream.next());
    clock.fire();
    clock.fire();

    expect(await waiting).toBe("hc_stream_lost");
    await peer.closed;
    expect(clock.live()).toEqual([]);
    peer.stop();
  });

  test("an overdue watchdog lets what already arrived be read before it gives up", async () => {
    const clock = virtualTimers();
    const said = Promise.withResolvers<(line: string) => void>();
    const peer = fakePeer((socket) => {
      socket.write(snapshotLine);
      said.resolve((line) => socket.write(line));
    });
    const stream = hcEvents({}, { socket: peer.path }, noConfig, { schedule: clock.schedule });
    await stream.next();
    const send = await said.promise;

    clock.fire();
    send(notify("event", { seq: 5 }));

    expect(await stream.next()).toMatchObject({ value: { kind: "event", value: { seq: 5 } } });
    expect(clock.live().map((timer) => timer.ms)).toEqual([45_000]);
    await stream.return?.();
    peer.stop();
  });

  test("a stream the consumer ends leaves no timer", async () => {
    const clock = virtualTimers();
    const peer = fakePeer((socket) => socket.write(snapshotLine));
    const stream = hcEvents({}, { socket: peer.path }, noConfig, { schedule: clock.schedule });
    await stream.next();

    await stream.return?.();

    expect(clock.live()).toEqual([]);
    await peer.closed;
    peer.stop();
  });
});

describe("how a consumer may drive the stream", () => {
  test("return() while it is still connecting closes the socket before any request", async () => {
    let asked = false;
    const peer = fakePeer(() => {
      asked = true;
    });
    const stream = hcEvents({}, { socket: peer.path }, noConfig);

    const first = stream.next();
    await stream.return?.();

    expect(await first).toEqual({ done: true, value: undefined });
    await peer.closed;
    expect(asked).toBe(false);
    peer.stop();
  });

  test("several next() calls at once are answered in order, then the loss", async () => {
    const peer = fakePeer((socket) => socket.end(`${snapshotLine}${notify("event", { seq: 5 })}`));
    const stream = hcEvents({}, { socket: peer.path }, noConfig);

    const [first, second, third] = [stream.next(), stream.next(), kindOf(stream.next())];

    expect([(await first).value?.kind, (await second).value?.kind]).toEqual(["snapshot", "event"]);
    expect(await third).toBe("hc_stream_lost");
    peer.stop();
  });

  test("a throw in the consumer's loop closes the socket", async () => {
    const peer = fakePeer((socket) => socket.write(snapshotLine));
    const stream = hcEvents({}, { socket: peer.path }, noConfig);

    const thrown = (async () => {
      for await (const event of stream) throw new Error(`stop at ${event.kind}`);
    })();

    expect(await kindOf(thrown)).toBe("Error: stop at snapshot");
    await peer.closed;
    peer.stop();
  });
});
