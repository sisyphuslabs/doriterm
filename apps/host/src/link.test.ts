import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import { ByteQueue } from "./link.ts";

/** Promises alive now: a pump that awaits itself keeps one for every chunk until the stream ends. */
function livePromises(): number {
  Bun.gc(true);
  return heapStats().objectTypeCounts["Promise"] ?? 0;
}

describe("ByteQueue", () => {
  test("delivers a deep continuous stream in strict order without retaining an O(N) promise chain", async () => {
    const total = 20_000;
    const errors: unknown[] = [];
    let drained = 0;
    let backlog = 0;
    const done = Promise.withResolvers<void>();
    const queue = new ByteQueue({
      onBacklog: () => {
        backlog += 1;
      },
      onDrained: () => {
        drained += 1;
        if (received === total) done.resolve();
      },
      onError: (error) => errors.push(error),
    });

    let received = 0;
    let outOfOrder = 0;
    const pauseAt = 10_000;
    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let aliveEarly = 0;
    let aliveLate = 0;

    queue.setHandler(async (chunk) => {
      const seq = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength).getUint32(0, true);
      if (seq !== received) outOfOrder += 1;
      received += 1;
      await Promise.resolve();
      if (received === 1_000) aliveEarly = livePromises();
      if (received === pauseAt) {
        aliveLate = livePromises();
        paused.resolve();
        await resume.promise;
      }
    });

    for (let i = 0; i < total; i += 1) {
      const buf = new Uint8Array(4);
      new DataView(buf.buffer).setUint32(0, i, true);
      queue.push(buf);
    }

    await paused.promise;
    resume.resolve();
    await done.promise;

    expect(errors).toEqual([]);
    expect(received).toBe(total);
    expect(outOfOrder).toBe(0);
    expect(drained).toBe(1);
    expect(backlog).toBe(total - 1);
    expect(aliveLate - aliveEarly).toBeLessThan(1_000);
  });

  test("resets pumping state on sync and async handler errors so later pushes continue delivering", async () => {
    const errors: unknown[] = [];
    const seen: number[] = [];
    const syncErrored = Promise.withResolvers<void>();
    const asyncErrored = Promise.withResolvers<void>();
    const afterSync = Promise.withResolvers<void>();
    const afterAsync = Promise.withResolvers<void>();
    const queue = new ByteQueue({
      onError: (error) => {
        errors.push(error);
        if (errors.length === 1) syncErrored.resolve();
        if (errors.length === 2) asyncErrored.resolve();
      },
    });

    let mode: "sync-throw" | "async-reject" | "ok" = "sync-throw";
    queue.setHandler((chunk) => {
      const value = chunk[0] ?? -1;
      if (mode === "sync-throw") {
        mode = "ok";
        throw new Error(`sync-${value}`);
      }
      if (mode === "async-reject") {
        mode = "ok";
        return Promise.resolve().then(() => {
          throw new Error(`async-${value}`);
        });
      }
      seen.push(value);
      if (seen.length === 1) afterSync.resolve();
      if (seen.length === 2) afterAsync.resolve();
      return undefined;
    });

    queue.push(Uint8Array.of(1));
    await syncErrored.promise;
    expect(errors.map(String)).toEqual(["Error: sync-1"]);

    queue.push(Uint8Array.of(2));
    await afterSync.promise;
    expect(seen).toEqual([2]);

    mode = "async-reject";
    queue.push(Uint8Array.of(3));
    await asyncErrored.promise;
    expect(errors.map(String)).toEqual(["Error: sync-1", "Error: async-3"]);

    queue.push(Uint8Array.of(4));
    await afterAsync.promise;
    expect(seen).toEqual([2, 4]);
  });

  test("clear drops queued chunks while in flight, calls onDrained, and allows a new handler later", async () => {
    const gate = Promise.withResolvers<void>();
    const drained = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    const seen: number[] = [];
    const queue = new ByteQueue({
      onDrained: () => drained.resolve(),
      onError: (error) => {
        throw error;
      },
    });

    queue.setHandler(async (chunk) => {
      seen.push(chunk[0] ?? -1);
      await gate.promise;
    });
    queue.push(Uint8Array.of(1));
    queue.push(Uint8Array.of(2));
    queue.push(Uint8Array.of(3));

    queue.clear();
    gate.resolve();
    await drained.promise;
    expect(seen).toEqual([1]);

    queue.setHandler((chunk) => {
      seen.push(chunk[0] ?? -1);
      resumed.resolve();
    });
    queue.push(Uint8Array.of(4));
    await resumed.promise;
    expect(seen).toEqual([1, 4]);
  });
});
