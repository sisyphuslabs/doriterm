import { describe, expect, test } from "bun:test";
import { CreditCoalescer, MANUAL_CREDIT_QUIET_MS, MANUAL_CREDIT_STEP_BYTES } from "./credit-coalescer.ts";
import { FRAME_BYTES, OutputPacer, type Timer } from "./output-pacer.ts";

function fakeClock(): { now: () => number; after: Timer; advance: (ms: number) => void; pendingTimers: () => number } {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const after: Timer = (run, ms) => {
    const id = nextId++;
    timers.set(id, { at: now + ms, run });
    return () => {
      timers.delete(id);
    };
  };
  const advance = (ms: number): void => {
    now += ms;
    while (true) {
      let due: [number, { at: number; run: () => void }] | undefined;
      for (const entry of timers) {
        if (entry[1].at <= now && (due === undefined || entry[1].at < due[1].at)) due = entry;
      }
      if (due === undefined) break;
      timers.delete(due[0]);
      due[1].run();
    }
  };
  return { now: () => now, after, advance, pendingTimers: () => timers.size };
}

describe("CreditCoalescer (manual consumed() batching for doriface-relay#85)", () => {
  test("holds sub-step credits until 64 KiB, then flushes once at 0 ms and cancels the quiet timer", () => {
    const clock = fakeClock();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), { after: clock.after });

    coalescer.add(FRAME_BYTES);
    coalescer.add(FRAME_BYTES);
    coalescer.add(FRAME_BYTES);
    expect(sent).toEqual([]);
    expect(clock.pendingTimers()).toBe(1);

    coalescer.add(FRAME_BYTES);
    expect(sent).toEqual([MANUAL_CREDIT_STEP_BYTES]);
    expect(clock.pendingTimers()).toBe(0);
  });

  test("flushes small interactive output once after the quiet window", () => {
    const clock = fakeClock();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), { after: clock.after });

    coalescer.add(12);
    coalescer.add(48);
    coalescer.add(120);
    expect(sent).toEqual([]);

    clock.advance(MANUAL_CREDIT_QUIET_MS - 1);
    expect(sent).toEqual([]);
    clock.advance(1);
    expect(sent).toEqual([180]);
  });

  test("discard() cancels pending quiet credit when the stream closes", () => {
    const clock = fakeClock();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), { after: clock.after });

    coalescer.add(512);
    coalescer.discard();
    clock.advance(MANUAL_CREDIT_QUIET_MS * 5);
    expect(sent).toEqual([]);
    expect(clock.pendingTimers()).toBe(0);
  });

  test("collapses many small OutputPacer chunks in one frame into a single credit return", () => {
    const clock = fakeClock();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), { after: clock.after });
    const frames: (() => void)[] = [];
    const pacer = new OutputPacer(
      () => undefined,
      (run) => {
        frames.push(run);
        return () => undefined;
      },
      clock.now,
      clock.after,
    );

    for (let i = 0; i < 20; i++) {
      pacer.push(new Uint8Array(64), (n) => coalescer.add(n));
    }
    const frame = frames.shift();
    if (!frame) throw new Error("expected frame");
    frame();

    expect(sent).toEqual([]);
    clock.advance(MANUAL_CREDIT_QUIET_MS);
    expect(sent).toEqual([20 * 64]);
  });
});
