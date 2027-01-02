import { afterEach, describe, expect, jest, test } from "bun:test";
import { CreditCoalescer, MANUAL_CREDIT_STEP_BYTES } from "./credit-coalescer.ts";
import { FRAME_BYTES } from "./catch-up.ts";
import { OutputPacer } from "./output-pacer.ts";

describe("CreditCoalescer manual credit batching", () => {
  afterEach(() => jest.useRealTimers());

  test("holds sub-step credits during an active flood and flushes synchronously at 64 KiB (#560)", () => {
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n));

    coalescer.add(FRAME_BYTES);
    coalescer.add(FRAME_BYTES);
    coalescer.add(FRAME_BYTES);
    expect(sent).toEqual([]);

    coalescer.add(FRAME_BYTES);
    expect(sent).toEqual([MANUAL_CREDIT_STEP_BYTES]);
  });

  test("during a multi-frame flood, holds sub-64 KiB credits through pauses and sends the tail only after quiet (#560)", () => {
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n));
    let timersScheduled = 0;
    const queuedFrames: (() => void)[] = [];
    const pacer = new OutputPacer(
      () => undefined,
      (run) => {
        queuedFrames.push(run);
        return () => undefined;
      },
      () => 0,
      () => {
        timersScheduled += 1;
        return () => undefined;
      },
    );
    jest.useFakeTimers();
    const stop = coalescer.watch(pacer);

    // Queue 5 * 16 KiB = 80 KiB (more than one 16 KiB frame, so pacer.busy stays true after frame 1..4).
    pacer.push(new Uint8Array(FRAME_BYTES * 5), (n) => coalescer.add(n));
    for (let i = 0; i < 3; i++) {
      const f = queuedFrames.shift();
      if (!f) throw new Error("expected frame");
      f();
    }
    jest.advanceTimersByTime(2_000);
    expect(sent).toEqual([]);
    expect(timersScheduled).toBe(0);

    // 4th frame reaches 64 KiB and flushes once synchronously.
    queuedFrames.shift()?.();
    expect(sent).toEqual([MANUAL_CREDIT_STEP_BYTES]);

    // The last 16 KiB waits for the quiet window once the queue drains.
    queuedFrames.shift()?.();
    jest.advanceTimersByTime(999);
    expect(sent).toEqual([MANUAL_CREDIT_STEP_BYTES]);
    jest.advanceTimersByTime(1);
    stop();
    expect(sent).toEqual([MANUAL_CREDIT_STEP_BYTES, FRAME_BYTES]);
    expect(timersScheduled).toBe(0);
  });

  test("discard() drops pending bytes on stream close", () => {
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n));
    coalescer.add(512);
    coalescer.discard();
    coalescer.flush();
    expect(sent).toEqual([]);
  });
});
