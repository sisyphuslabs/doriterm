import { describe, expect, test } from "bun:test";
import { LinkClosedError } from "./link.ts";
import { SessionLink } from "./session-link.ts";
import { ACK_INTERVAL_BYTES, decodeMux, MAX_UNACKED_BYTES, MuxType, SESSION_WINDOW_BYTES } from "./wire/index.ts";

const MiB = 1024 * 1024;

function closeCodes(frames: readonly Uint8Array[]): number[] {
  return frames
    .filter((frame) => frame[0] === 3)
    .map((frame) => new DataView(frame.buffer, frame.byteOffset).getUint16(5, true));
}

function recordingLink(): { readonly link: SessionLink; readonly frames: Uint8Array[] } {
  const frames: Uint8Array[] = [];
  return {
    link: new SessionLink(5, undefined, {
      sendFrame: (frame) => (frames.push(frame), "sent"),
      release: () => {},
      answer: () => true,
    }),
    frames,
  };
}

const typesOf = (frames: readonly Uint8Array[]): number[] => frames.map((frame) => decodeMux(frame).type);

/** Two sessions back to back: each one's DATA reaches the other's reader, each one's CREDIT credits the other. */
function backToBack(): { readonly a: SessionLink; readonly b: SessionLink; readonly sentByA: () => number } {
  const ends: { a?: SessionLink; b?: SessionLink } = {};
  let sentByA = 0;
  const wire =
    (from: "a" | "b") =>
    (frame: Uint8Array<ArrayBuffer>): "sent" => {
      const other = from === "a" ? ends.b : ends.a;
      const decoded = decodeMux(frame);
      if (decoded.type === MuxType.Data) {
        if (from === "a") sentByA += 1;
        other?.deliver(decoded.payload);
      }
      if (decoded.type === MuxType.Credit) other?.credited(decoded.bytes);
      return "sent";
    };
  const a = new SessionLink(1, undefined, { sendFrame: wire("a"), release: () => {}, answer: () => true });
  const b = new SessionLink(1, undefined, { sendFrame: wire("b"), release: () => {}, answer: () => true });
  Object.assign(ends, { a, b });
  a.onData(() => {});
  b.onData(() => {});
  a.credited(0);
  b.credited(0);
  return { a, b, sentByA: () => sentByA };
}

describe("SessionLink", () => {
  test("an uncredited residue below 64 KiB never wedges a later message bigger than the window minus it", () => {
    const { a, sentByA } = backToBack();
    void a.send(new Uint8Array(1));
    void a.send(new Uint8Array(SESSION_WINDOW_BYTES));
    expect(sentByA()).toBe(2);
  });

  test("a write the uplink can no longer carry rejects instead of vanishing", async () => {
    const link = new SessionLink(1, undefined, { sendFrame: () => "refused", release: () => {}, answer: () => true });
    await expect(link.send(new Uint8Array([1]))).rejects.toBeInstanceOf(LinkClosedError);
  });

  test.each([
    [4401, 4401],
    [4429, 4429],
    [1011, 1011],
    [undefined, 1000],
  ])("close(%p) tells the relay %p in the CLOSE frame", (code, sent) => {
    const frames: Uint8Array[] = [];
    const link = new SessionLink(7, "Q7M", {
      sendFrame: (frame) => (frames.push(frame), "sent"),
      release: () => {},
      answer: () => true,
    });
    link.close(code, "refused");
    const [frame] = frames;
    expect(frame?.[0]).toBe(3);
    expect(frame === undefined ? -1 : new DataView(frame.buffer, frame.byteOffset).getUint16(5, true)).toBe(sent);
  });

  test("a write the uplink carried resolves with the DATA frame sent", async () => {
    const frames: Uint8Array[] = [];
    const link = new SessionLink(1, undefined, {
      sendFrame: (frame) => (frames.push(frame), "sent"),
      release: () => {},
      answer: () => true,
    });
    await link.send(new Uint8Array([9]));
    expect(frames).toEqual([new Uint8Array([2, 1, 0, 0, 0, 9])]);
  });

  test("a session whose reader keeps up stays open well past 4 MiB of total traffic", async () => {
    const { link, frames } = recordingLink();
    let taken = 0;
    let next = Promise.withResolvers<void>();
    link.onData((bytes) => {
      taken += bytes.byteLength;
      next.resolve();
    });
    const feed = async (left: number): Promise<void> => {
      if (left === 0) return;
      next = Promise.withResolvers<void>();
      link.deliver(new Uint8Array(MiB));
      if (closeCodes(frames).length > 0) return;
      await next.promise;
      return feed(left - 1);
    };
    await feed(12);
    expect(taken).toBe(12 * MiB);
    expect(closeCodes(frames)).toEqual([]);
  });

  test("exactly 4 MiB waiting for the reader is allowed; one byte more closes only this session with 4408", () => {
    const { link, frames } = recordingLink();
    link.deliver(new Uint8Array(MAX_UNACKED_BYTES));
    expect(closeCodes(frames)).toEqual([]);
    link.deliver(new Uint8Array(1));
    expect(closeCodes(frames)).toEqual([4408]);
  });

  test("after the relay's zero CREDIT, sends past the window wait and go in order as CREDIT returns", async () => {
    const { link, frames } = recordingLink();
    const half = new Uint8Array(SESSION_WINDOW_BYTES / 2 + 1);
    expect(link.credited(0)).toBe(true);
    const sends = [link.send(half), link.send(half), link.send(half)];
    await sends[0];
    expect(frames).toHaveLength(1);
    expect(link.credited(half.byteLength)).toBe(true);
    await sends[1];
    expect(frames).toHaveLength(2);
    expect(link.credited(2 * half.byteLength)).toBe(false);
    link.close();
    expect(await sends[2]?.catch((error: unknown) => error)).toBeInstanceOf(LinkClosedError);
  });

  test("once credit flows, the bytes its consumer took are credited back every 64 KiB step of the contract", async () => {
    const { link, frames } = recordingLink();
    link.credited(0);
    const taken: number[] = [];
    const allTaken = Promise.withResolvers<void>();
    link.onData((bytes) => {
      if (taken.push(bytes.byteLength) === 3) allTaken.resolve();
    });
    const part = Math.ceil(64 * 1024 * 0.6);
    for (const size of [part, part, part]) link.deliver(new Uint8Array(size));
    await allTaken.promise;
    expect(taken).toEqual([part, part, part]);
    const credits = frames.map((frame) => decodeMux(frame)).filter((frame) => frame.type === MuxType.Credit);
    expect(credits).toEqual([{ type: MuxType.Credit, sessionId: 5, bytes: part * 2 }]);
    expect(typesOf(frames)).toEqual([MuxType.Credit]);
  });

  test("a host that credits every 64 KiB and acks every 256 KiB streams 4 MiB without stalling", async () => {
    expect(ACK_INTERVAL_BYTES).toBe(256 * 1024);
    expect(SESSION_WINDOW_BYTES).toBeGreaterThanOrEqual(2 * ACK_INTERVAL_BYTES);
    expect(MAX_UNACKED_BYTES).toBeGreaterThanOrEqual(4 * ACK_INTERVAL_BYTES);
    const ends: { a?: SessionLink; b?: SessionLink } = {};
    let creditFrames = 0;
    let receivedBytes = 0;
    const wire =
      (from: "a" | "b") =>
      (frame: Uint8Array<ArrayBuffer>): "sent" => {
        const other = from === "a" ? ends.b : ends.a;
        const decoded = decodeMux(frame);
        if (decoded.type === MuxType.Data) other?.deliver(decoded.payload);
        if (decoded.type === MuxType.Credit) {
          creditFrames += 1;
          other?.credited(decoded.bytes);
        }
        return "sent";
      };
    const a = new SessionLink(1, undefined, { sendFrame: wire("a"), release: () => {}, answer: () => true });
    const b = new SessionLink(1, undefined, { sendFrame: wire("b"), release: () => {}, answer: () => true });
    Object.assign(ends, { a, b });
    a.onData(() => {});
    b.onData((bytes) => {
      receivedBytes += bytes.byteLength;
    });
    a.credited(0);
    b.credited(0);

    // Send 4 MiB in 64 KiB chunks (Noise max-record sized) plus a tiny 17-byte tail: never stalls.
    const totalChunks = 64;
    const chunkSize = 64 * 1024;
    await Promise.all([
      ...Array.from({ length: totalChunks }, () => a.send(new Uint8Array(chunkSize))),
      a.send(new Uint8Array(17)),
    ]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(receivedBytes).toBe(totalChunks * chunkSize + 17);
    // One CREDIT for each 64 KiB step of the contract; the 17-byte tail stays uncredited.
    expect(creditFrames).toBe(64);
  });
});
