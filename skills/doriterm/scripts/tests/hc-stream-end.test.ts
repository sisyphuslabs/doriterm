import { expect, jest, test } from "bun:test";
import type { Socket } from "node:net";
import { hasCode } from "../src/errors.ts";
import { openStream, type HcStream } from "../src/hc-stream.ts";
import { credit, frame, framedPeer, opened } from "./support/framed-peer.ts";

const WINDOW = 256 * 1024;
const DATA = 0;
const CLOSE = 2;
const open = (path: string, onData: (bytes: Uint8Array) => void = () => {}): Promise<HcStream> =>
  openStream(path, "net.connect", { port: 1 }, onData);
const settled = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => error,
  );

test("close() delivers every byte write() resolved for, then the close", async () => {
  const peer = Promise.withResolvers<Socket>();
  const ended = Promise.withResolvers<void>();
  const got = { bytes: 0, closes: 0 };
  const path = await framedPeer({
    // The peer reads nothing more until the caller has closed.
    onCall: (socket) => {
      socket.write(opened);
      socket.pause();
      peer.resolve(socket);
    },
    onFrame: (_socket, kind, payload) => {
      if (kind === DATA) got.bytes += payload.length;
      if (kind === CLOSE) got.closes += 1;
    },
    onEnd: (socket) => {
      socket.end();
      ended.resolve();
    },
  });
  const stream = await open(path);

  await stream.write(new Uint8Array(WINDOW));
  stream.close();
  (await peer.promise).resume();
  await ended.promise;

  expect(got).toEqual({ bytes: WINDOW, closes: 1 });
});

test("after close() the peer can still send without a reset, and closed waits for it", async () => {
  const flushed = Promise.withResolvers<unknown>();
  const path = await framedPeer({
    onCall: (socket) => socket.write(opened),
    onEnd: (socket) => {
      socket.on("error", flushed.resolve);
      // More than the socket buffers hold: it is only taken if the caller still reads.
      socket.write(frame(3, DATA, new Uint8Array(8 * 1024 * 1024)), (error) => {
        flushed.resolve(error ?? "taken");
        socket.end();
      });
    },
  });
  const seen: number[] = [];
  const stream = await open(path, (bytes) => seen.push(bytes.length));

  stream.close();

  expect(await flushed.promise).toBe("taken");
  expect(await stream.closed).toBeUndefined();
  expect(seen).toEqual([]);
});

test("close() refuses later writes and ends the ones still waiting for credit", async () => {
  const stream = await open(await framedPeer({ onCall: (socket) => socket.write(opened) }));

  const waiting = settled(stream.write(new Uint8Array(WINDOW + 1)));
  stream.close();
  const late = settled(stream.write(new Uint8Array(1)));

  expect(hasCode(await waiting, "hc_stream_lost")).toBe(true);
  expect(hasCode(await late, "hc_stream_lost")).toBe(true);
});

test("a write made in onData starts after the write still waiting for credit", async () => {
  const parts: string[] = [];
  const all = Promise.withResolvers<void>();
  const path = await framedPeer({
    onCall: (socket) => socket.write(opened),
    onFrame: (socket, kind, payload) => {
      if (kind !== DATA) return;
      parts.push(payload.toString());
      const size = parts.join("").length;
      // Credit and a message in one chunk: onData runs before any waiting write can resume.
      if (size === WINDOW) {
        socket.write(Buffer.concat([credit(WINDOW), frame(3, DATA, Buffer.from("ping"))]));
      }
      if (size === WINDOW + 8) all.resolve();
    },
  });
  const answers: Promise<void>[] = [];
  const stream: HcStream = await open(path, () => {
    answers.push(stream.write(Buffer.from("next")));
  });

  await stream.write(Buffer.from(`${"a".repeat(WINDOW)}tail`));
  await all.promise;
  await Promise.all(answers);
  stream.close();

  expect(parts.join("").slice(-8)).toBe("tailnext");
});

test("what onData throws ends the stream and rejects closed", async () => {
  const path = await framedPeer({
    onCall: (socket) =>
      socket.write(
        Buffer.concat([opened, frame(3, DATA, Buffer.from("1")), frame(3, DATA, Buffer.from("2"))]),
      ),
  });
  const seen: string[] = [];

  const stream = await open(path, (bytes) => {
    seen.push(Buffer.from(bytes).toString());
    throw new Error("the consumer broke");
  });

  expect(String(await settled(stream.closed))).toBe("Error: the consumer broke");
  expect(seen).toEqual(["1"]);
  expect(hasCode(await settled(stream.write(new Uint8Array(1))), "hc_stream_lost")).toBe(true);
});

test("a core that never answers, nor closes, is hc_timeout, with the socket closed whole", async () => {
  let peer: Socket | undefined;
  const called = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<void>();
  const path = await framedPeer({
    onCall: (socket) => {
      socket.on("close", () => ended.resolve());
      // Writing to a socket that was only half-closed goes on for ever; a closed one fails.
      socket.on("error", () => {});
      called.resolve();
      peer = socket;
    },
    onEnd: () => peer?.write("still here"),
  });
  jest.useFakeTimers();
  try {
    const opening = settled(open(path));
    await called.promise;
    jest.advanceTimersByTime(240_000);
    expect(hasCode(await opening, "hc_timeout")).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
  await ended.promise;
});
