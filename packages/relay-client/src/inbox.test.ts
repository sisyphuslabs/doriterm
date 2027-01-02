import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import { Inbox } from "./inbox.ts";

/** Promises alive now: a pump that awaits itself keeps one for every chunk until the stream ends. */
function livePromises(): number {
  Bun.gc(true);
  return heapStats().objectTypeCounts["Promise"] ?? 0;
}

describe("Inbox", () => {
  test("pumps a deep continuous stream in strict order, with in-order onConsumed, and keeps no promise per chunk", async () => {
    const total = 20_000;
    const errors: unknown[] = [];
    let consumed = 0;
    let consumedOutOfOrder = 0;
    let received = 0;
    let receivedOutOfOrder = 0;
    const done = Promise.withResolvers<void>();
    const inbox = new Inbox(
      (error) => errors.push(error),
      (chunk) => {
        const seq = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength).getUint32(0, true);
        if (seq !== consumed) consumedOutOfOrder += 1;
        consumed += 1;
        if (consumed === total) done.resolve();
      },
    );

    let aliveEarly = 0;
    let aliveLate = 0;
    inbox.add(async (chunk) => {
      const seq = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength).getUint32(0, true);
      if (seq !== received) receivedOutOfOrder += 1;
      received += 1;
      await Promise.resolve();
      if (received === 1_000) aliveEarly = livePromises();
      if (received === 10_000) aliveLate = livePromises();
    });

    for (let i = 0; i < total; i += 1) {
      const buf = new Uint8Array(4);
      new DataView(buf.buffer).setUint32(0, i, true);
      inbox.push(buf);
    }

    await done.promise;
    expect(errors).toEqual([]);
    expect(received).toBe(total);
    expect(consumed).toBe(total);
    expect(receivedOutOfOrder).toBe(0);
    expect(consumedOutOfOrder).toBe(0);
    expect(aliveLate - aliveEarly).toBeLessThan(1_000);
  });

  test("reports listener errors and resumes delivering subsequent chunks", async () => {
    const errors: unknown[] = [];
    const seen: number[] = [];
    const errored = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    const inbox = new Inbox((error) => {
      errors.push(error);
      errored.resolve();
    });
    let failFirst = true;
    inbox.add(async (chunk) => {
      const value = chunk[0] ?? -1;
      if (failFirst) {
        failFirst = false;
        await Promise.resolve();
        throw new Error(`boom-${value}`);
      }
      seen.push(value);
      resumed.resolve();
    });

    inbox.push(Uint8Array.of(1));
    await errored.promise;
    expect(errors.map(String)).toEqual(["Error: boom-1"]);

    inbox.push(Uint8Array.of(2));
    await resumed.promise;
    expect(seen).toEqual([2]);
  });

  test("clear drops queued chunks and reports each dropped chunk to onConsumed", () => {
    const dropped: number[] = [];
    const inbox = new Inbox(
      () => {},
      (chunk) => dropped.push(chunk[0] ?? -1),
    );
    inbox.push(Uint8Array.of(7));
    inbox.push(Uint8Array.of(8));
    inbox.clear();
    expect(dropped).toEqual([7, 8]);
  });
});
