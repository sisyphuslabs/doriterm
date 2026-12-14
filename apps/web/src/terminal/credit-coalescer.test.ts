import { describe, expect, test } from "bun:test";
import { CreditCoalescer, MANUAL_CREDIT_STEP_BYTES } from "./credit-coalescer.ts";
import { FRAME_BYTES, OutputPacer } from "./output-pacer.ts";

describe("CreditCoalescer (zero-timer, zero-extra-rAF manual credit batching)", () => {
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

  test("flushes a drained frame's tail synchronously with zero timers and zero extra rAF callbacks (idle-cost)", () => {
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n));
    let framesScheduled = 0;
    let timersScheduled = 0;
    const queuedFrames: (() => void)[] = [];
    const pacer = new OutputPacer(
      () => undefined,
      (run) => {
        framesScheduled += 1;
        queuedFrames.push(run);
        return () => undefined;
      },
      () => 0,
      () => {
        timersScheduled += 1;
        return () => undefined;
      },
    );
    pacer.onWrite(() => {
      if (!pacer.busy) coalescer.flush();
    });

    for (let i = 0; i < 20; i++) {
      pacer.push(new Uint8Array(64), (n) => coalescer.add(n));
    }
    expect(framesScheduled).toBe(1);
    const run = queuedFrames.shift();
    if (!run) throw new Error("expected one draw frame");
    run();

    // All 20 chunks collapsed into ONE consumed() call inside that draw frame, with 0 follow-up frames/timers.
    expect(sent).toEqual([20 * 64]);
    expect(framesScheduled).toBe(1);
    expect(timersScheduled).toBe(0);
  });

  test("during a multi-frame flood, holds sub-64 KiB credits across paused frames without scheduling timers (#560)", () => {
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
    pacer.onWrite(() => {
      if (!pacer.busy) coalescer.flush();
    });

    // Queue 5 * 16 KiB = 80 KiB (more than one 16 KiB frame, so pacer.busy stays true after frame 1..4).
    pacer.push(new Uint8Array(FRAME_BYTES * 5), (n) => coalescer.add(n));
    for (let i = 0; i < 3; i++) {
      const f = queuedFrames.shift();
      if (!f) throw new Error("expected frame");
      f();
    }
    expect(sent).toEqual([]);
    expect(timersScheduled).toBe(0);

    // 4th frame reaches 64 KiB and flushes once synchronously.
    queuedFrames.shift()?.();
    expect(sent).toEqual([MANUAL_CREDIT_STEP_BYTES]);

    // 5th frame drains the queue (!pacer.busy) and flushes the final 16 KiB synchronously.
    queuedFrames.shift()?.();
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
