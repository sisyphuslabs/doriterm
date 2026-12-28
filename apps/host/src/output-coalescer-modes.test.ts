import { describe, expect, test } from "bun:test";
import { MAX_PLAINTEXT } from "@doriface/crypto";
import { encodeFrame, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import {
  COALESCE_WINDOW_MS,
  IDLE_COALESCE_WINDOW_MS,
  INTERACTIVE_WINDOW_MS,
  OutputCoalescer,
  type OutputCoalescerOptions,
} from "./output-coalescer.ts";
import { type FakeTimer, VirtualClock } from "./testing/virtual-clock.ts";

interface Sent {
  readonly at: number;
  readonly bytes: number[];
}

function rig(options: OutputCoalescerOptions<FakeTimer> = {}) {
  const clock = new VirtualClock();
  const sent: Sent[] = [];
  const coalescer = new OutputCoalescer((bytes) => void sent.push({ at: clock.now(), bytes: [...bytes] }), {
    now: clock.now,
    schedule: clock.schedule,
    cancel: clock.cancel,
    ...options,
  });
  return { clock, sent, coalescer };
}

async function stream40Hz(clock: VirtualClock, coalescer: OutputCoalescer<FakeTimer>): Promise<void> {
  for (let index = 0; index < 12; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- reads arrive one after another on the virtual clock
    if (index > 0) await clock.advance(25);
    // oxlint-disable-next-line no-await-in-loop -- sequential stdout pump
    await coalescer.push(Uint8Array.of(index));
  }
}

describe("OutputCoalescer interactive and unattended modes", () => {
  test("starts interactive and turns unattended INTERACTIVE_WINDOW_MS after the last input", async () => {
    const { clock, coalescer } = rig();
    expect(coalescer.interactive).toBe(true);
    await clock.advance(INTERACTIVE_WINDOW_MS - 1);
    expect(coalescer.interactive).toBe(true);
    await clock.advance(1);
    expect(coalescer.interactive).toBe(false);
    coalescer.markInput();
    expect(coalescer.interactive).toBe(true);
  });

  test("typing after markInput() still flushes its echo at 0 ms on the leading edge", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(10_000);
    expect(coalescer.interactive).toBe(false);

    coalescer.markInput();
    const echo = coalescer.push(Uint8Array.of(0x61));
    expect(sent).toEqual([{ at: 10_000, bytes: [0x61] }]);
    expect(clock.activeTimers()).toBe(0);
    await echo;

    await clock.advance(COALESCE_WINDOW_MS);
    coalescer.markInput();
    await coalescer.push(Uint8Array.of(0x62));
    expect(sent.at(-1)).toEqual({ at: 10_000 + COALESCE_WINDOW_MS, bytes: [0x62] });
    expect(clock.activeTimers()).toBe(0);
  });

  test("unattended 40 Hz output leaves as one record per 75 ms window: 4 records instead of 12", async () => {
    const baseline = rig({ interactiveWindowMs: Number.POSITIVE_INFINITY });
    await baseline.clock.advance(1_000);
    await stream40Hz(baseline.clock, baseline.coalescer);
    await baseline.clock.advance(IDLE_COALESCE_WINDOW_MS);
    // Leading edge alone: every read is >= 16 ms after the last send, so each leaves on its own.
    expect(baseline.sent).toHaveLength(12);

    const { clock, sent, coalescer } = rig();
    await clock.advance(1_000);
    await stream40Hz(clock, coalescer);
    expect(clock.activeTimers()).toBe(1);
    await clock.advance(IDLE_COALESCE_WINDOW_MS);

    expect(sent).toEqual([
      { at: 1_075, bytes: [0, 1, 2] },
      { at: 1_150, bytes: [3, 4, 5] },
      { at: 1_225, bytes: [6, 7, 8] },
      { at: 1_300, bytes: [9, 10, 11] },
    ]);
    expect(clock.activeTimers()).toBe(0);
    expect(1 - sent.length / baseline.sent.length).toBeCloseTo(2 / 3);
  });

  test("an unattended buffer reaching maxBytes leaves at once and its tail waits for the 75 ms window", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(1_000);
    const big = new Uint8Array(MAX_PLAINTEXT + 100).fill(7);
    await coalescer.push(big.subarray(0, 40_000));
    expect(sent).toHaveLength(0);
    await coalescer.push(big.subarray(40_000));
    expect(sent.map((record) => [record.at, record.bytes.length])).toEqual([[1_000, MAX_PLAINTEXT]]);
    expect(coalescer.bufferedBytes).toBe(100);

    await clock.advance(IDLE_COALESCE_WINDOW_MS - 1);
    expect(sent).toHaveLength(1);
    await clock.advance(1);
    expect(sent.map((record) => [record.at, record.bytes.length])).toEqual([
      [1_000, MAX_PLAINTEXT],
      [1_075, 100],
    ]);
    expect(clock.activeTimers()).toBe(0);
  });

  test("markInput() while an unattended timer is pending sends the held output now and returns to 0 ms", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(1_000);
    await coalescer.push(Uint8Array.of(1));
    await clock.advance(25);
    await coalescer.push(Uint8Array.of(2));
    expect(sent).toHaveLength(0);
    expect(clock.activeTimers()).toBe(1);

    await clock.advance(10);
    coalescer.markInput();
    expect(sent).toEqual([{ at: 1_035, bytes: [1, 2] }]);
    expect(clock.activeTimers()).toBe(0);

    await clock.advance(COALESCE_WINDOW_MS);
    await coalescer.push(Uint8Array.of(3));
    expect(sent.at(-1)).toEqual({ at: 1_035 + COALESCE_WINDOW_MS, bytes: [3] });
    expect(clock.activeTimers()).toBe(0);
  });

  test("markInput() leaves a pending interactive burst timer alone", async () => {
    const { clock, sent, coalescer } = rig();
    await coalescer.push(Uint8Array.of(1));
    await coalescer.push(Uint8Array.of(2));
    coalescer.markInput();
    expect(sent).toEqual([{ at: 0, bytes: [1] }]);
    expect(clock.activeTimers()).toBe(1);
    await clock.advance(COALESCE_WINDOW_MS);
    expect(sent).toEqual([
      { at: 0, bytes: [1] },
      { at: COALESCE_WINDOW_MS, bytes: [2] },
    ]);
  });

  test("flush() drains unattended output and destroy() drops it, with no timer left either way", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(1_000);
    await coalescer.push(Uint8Array.of(1));
    await coalescer.push(Uint8Array.of(2));
    expect(clock.activeTimers()).toBe(1);
    await coalescer.flush();
    expect(sent).toEqual([{ at: 1_000, bytes: [1, 2] }]);
    expect(clock.activeTimers()).toBe(0);

    await coalescer.push(Uint8Array.of(3));
    expect(clock.activeTimers()).toBe(1);
    coalescer.destroy();
    expect(clock.activeTimers()).toBe(0);
    expect(coalescer.bufferedBytes).toBe(0);
    coalescer.markInput();
    await coalescer.push(Uint8Array.of(4));
    await clock.advance(1_000);
    expect(sent).toEqual([{ at: 1_000, bytes: [1, 2] }]);
    expect(clock.activeTimers()).toBe(0);
  });
});

const answer = (id: number): Uint8Array =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, new TextEncoder().encode(`{"jsonrpc":"2.0","id":${id},"result":{}}\n`));
const output = (text: string): Uint8Array => encodeFrame(2, FrameKind.Data, new TextEncoder().encode(text));

describe("OutputCoalescer answers and output", () => {
  test("an answer does not take the place of the key's echo behind it: both leave at 0 ms", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(100);
    await coalescer.push(answer(1));
    await clock.advance(5);
    await coalescer.push(output("a"));
    expect(sent).toEqual([
      { at: 100, bytes: [...answer(1)] },
      { at: 105, bytes: [...output("a")] },
    ]);
  });

  test("an answer right behind output leaves at once, and output behind both keeps its window", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(100);
    await coalescer.push(output("a"));
    await clock.advance(5);
    await coalescer.push(answer(1));
    await coalescer.push(output("b"));
    await clock.advance(COALESCE_WINDOW_MS);
    expect(sent.map(({ at }) => at)).toEqual([100, 105, 100 + COALESCE_WINDOW_MS]);
  });

  test("an echo does not wait for answers held back before it: they leave with it, in order", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(100);
    await coalescer.push(answer(1));
    await clock.advance(2);
    await coalescer.push(answer(2));
    await clock.advance(3);
    await coalescer.push(output("a"));
    expect(sent).toEqual([
      { at: 100, bytes: [...answer(1)] },
      { at: 105, bytes: [...answer(2), ...output("a")] },
    ]);
    expect(clock.activeTimers()).toBe(0);
  });

  test("answers that left by their own timer do not hold the echo behind them", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(100);
    await coalescer.push(answer(1));
    await clock.advance(2);
    await coalescer.push(answer(2));
    await clock.advance(COALESCE_WINDOW_MS);
    await coalescer.push(output("a"));
    expect(sent.map(({ at }) => at)).toEqual([100, 100 + COALESCE_WINDOW_MS, 102 + COALESCE_WINDOW_MS]);
  });

  test("answers one after another share a window of their own", async () => {
    const { clock, sent, coalescer } = rig();
    await clock.advance(100);
    for (let id = 0; id < 100; id += 1) {
      // oxlint-disable-next-line no-await-in-loop -- sequential stdout pump
      await coalescer.push(answer(id));
      // oxlint-disable-next-line no-await-in-loop -- reads arrive one after another on the virtual clock
      await clock.advance(1);
    }
    await clock.advance(COALESCE_WINDOW_MS);
    expect(sent.length).toBeLessThanOrEqual(2 * Math.ceil(100 / COALESCE_WINDOW_MS) + 1);
    expect(sent.flatMap(({ bytes }) => bytes)).toEqual(Array.from({ length: 100 }, (_, id) => [...answer(id)]).flat());
  });

  test("whatever the reads cut the stream into, every byte leaves once and in order", async () => {
    let seed = 7;
    const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
    const frames = Array.from({ length: 400 }, (_, at) => [...(next(2) === 0 ? answer(at) : output(`x${at}`))]).flat();
    const { clock, sent, coalescer } = rig();
    for (let at = 0; at < frames.length;) {
      const size = 1 + next(120);
      // oxlint-disable-next-line no-await-in-loop -- sequential stdout pump
      await coalescer.push(Uint8Array.from(frames.slice(at, at + size)));
      at += size;
      // oxlint-disable-next-line no-await-in-loop -- reads arrive one after another on the virtual clock
      await clock.advance(next(12));
    }
    await coalescer.flush();
    expect(sent.flatMap(({ bytes }) => bytes)).toEqual(frames);
  });
});
