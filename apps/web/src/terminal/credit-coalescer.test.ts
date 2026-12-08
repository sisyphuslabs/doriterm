import { describe, expect, test } from "bun:test";
import {
  CreditCoalescer,
  type CreditFrame,
  MANUAL_CREDIT_QUIET_MS,
  MANUAL_CREDIT_STEP_BYTES,
} from "./credit-coalescer.ts";
import { FRAME_BYTES, OutputPacer, type Timer } from "./output-pacer.ts";

function fakeEnv(): {
  now: () => number;
  after: Timer;
  frame: CreditFrame;
  advance: (ms: number) => void;
  stepFrames: (count: number, stepMs?: number) => void;
  pendingTimers: () => number;
  pendingFrames: () => number;
} {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const frames = new Map<number, () => void>();
  const after: Timer = (run, ms) => {
    const id = nextId++;
    timers.set(id, { at: now + ms, run });
    return () => {
      timers.delete(id);
    };
  };
  const frame: CreditFrame = (run) => {
    const id = nextId++;
    frames.set(id, run);
    return () => {
      frames.delete(id);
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
  const stepFrames = (count: number, stepMs = 16): void => {
    for (let i = 0; i < count; i++) {
      now += stepMs;
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, run] of batch) run();
    }
  };
  return {
    now: () => now,
    after,
    frame,
    advance,
    stepFrames,
    pendingTimers: () => timers.size,
    pendingFrames: () => frames.size,
  };
}

describe("CreditCoalescer (manual consumed() batching for doriface-relay#85)", () => {
  test("holds sub-step credits until 64 KiB, then flushes once at 0 ms and cancels pending work", () => {
    const env = fakeEnv();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), {
      frame: env.frame,
      now: env.now,
      after: env.after,
      hidden: () => false,
    });

    coalescer.add(FRAME_BYTES);
    coalescer.add(FRAME_BYTES);
    coalescer.add(FRAME_BYTES);
    expect(sent).toEqual([]);
    expect(env.pendingFrames()).toBe(1);
    expect(env.pendingTimers()).toBe(0);

    coalescer.add(FRAME_BYTES);
    expect(sent).toEqual([MANUAL_CREDIT_STEP_BYTES]);
    expect(env.pendingFrames()).toBe(0);
    expect(env.pendingTimers()).toBe(0);
  });

  test("visible page never flushes pending credit while animation frames are paused (#560)", () => {
    const env = fakeEnv();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), {
      frame: env.frame,
      now: env.now,
      after: env.after,
      hidden: () => false,
    });

    coalescer.add(FRAME_BYTES);
    // 2 seconds elapse with rAF frozen (as in flood-input.e2e.ts #560): zero credit leaves.
    env.advance(2_000);
    expect(sent).toEqual([]);

    // Once animation frames resume, the queued credit flushes on the next frame.
    env.stepFrames(1, 16);
    expect(sent).toEqual([FRAME_BYTES]);
  });

  test("visible page coalesces small interactive output and flushes once after the quiet window on rAF", () => {
    const env = fakeEnv();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), {
      frame: env.frame,
      now: env.now,
      after: env.after,
      hidden: () => false,
    });

    coalescer.add(12);
    coalescer.add(48);
    coalescer.add(120);
    expect(sent).toEqual([]);

    env.stepFrames(6, 16); // 96 ms < 100 ms
    expect(sent).toEqual([]);
    env.stepFrames(1, 16); // 112 ms >= 100 ms
    expect(sent).toEqual([180]);
  });

  test("hidden page flushes small pending credit after quietMs via timer without animation frames", () => {
    const env = fakeEnv();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), {
      frame: env.frame,
      now: env.now,
      after: env.after,
      hidden: () => true,
    });

    coalescer.add(512);
    env.advance(MANUAL_CREDIT_QUIET_MS - 1);
    expect(sent).toEqual([]);
    env.advance(1);
    expect(sent).toEqual([512]);
  });

  test("discard() cancels pending quiet credit when the stream closes", () => {
    const env = fakeEnv();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), {
      frame: env.frame,
      now: env.now,
      after: env.after,
      hidden: () => false,
    });

    coalescer.add(512);
    coalescer.discard();
    env.stepFrames(10, 20);
    expect(sent).toEqual([]);
    expect(env.pendingFrames()).toBe(0);
  });

  test("collapses many small OutputPacer chunks in one frame into a single credit return", () => {
    const env = fakeEnv();
    const sent: number[] = [];
    const coalescer = new CreditCoalescer((n) => sent.push(n), {
      frame: env.frame,
      now: env.now,
      after: env.after,
      hidden: () => false,
    });
    const pacer = new OutputPacer(() => undefined, env.frame, env.now, env.after);

    for (let i = 0; i < 20; i++) {
      pacer.push(new Uint8Array(64), (n) => coalescer.add(n));
    }
    env.stepFrames(1, 16); // OutputPacer draws all 20 chunks and queues 1 coalesced rAF credit
    expect(sent).toEqual([]);
    env.stepFrames(7, 16); // 112 ms >= 100 ms
    expect(sent).toEqual([20 * 64]);
  });
});
