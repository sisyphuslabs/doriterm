import { afterEach, expect, jest, test } from "bun:test";
import { CreditCoalescer, MANUAL_CREDIT_STEP_BYTES } from "./credit-coalescer.ts";
import { OutputPacer } from "./output-pacer.ts";

afterEach(() => jest.useRealTimers());

function printing() {
  jest.useFakeTimers();
  const sent: number[] = [];
  const frames: (() => void)[] = [];
  const credit = new CreditCoalescer((n) => sent.push(n));
  const pacer = new OutputPacer(
    () => undefined,
    (run) => {
      frames.push(run);
      return () => undefined;
    },
  );
  const stop = credit.watch(pacer);
  const push = (n: number) => pacer.push(new Uint8Array(n), (bytes) => credit.add(bytes));
  const draw = () => {
    const frame = frames.shift();
    if (frame === undefined) throw new Error("No output frame");
    frame();
  };
  return { sent, frames, credit, stop, push, draw };
}

test("90 s of small output returns four full steps and one quiet tail (#2398)", () => {
  const { sent, frames, push, draw, stop } = printing();
  for (let i = 0; i < 1800; i++) {
    push(150);
    draw();
    jest.advanceTimersByTime(50);
  }
  const step = Math.ceil(MANUAL_CREDIT_STEP_BYTES / 150) * 150;
  expect(sent.length).toBe(4);
  expect(sent).toEqual([step, step, step, step]);
  jest.advanceTimersByTime(949);
  expect(sent.length).toBe(4);
  jest.advanceTimersByTime(1);
  expect(sent.at(-1)).toBe(270_000 - step * 4);
  expect(sent).toHaveLength(5);
  expect(frames).toHaveLength(0);
  stop();
});

test("a queued draw during the quiet window holds the tail until draws resume (#560)", () => {
  const { push, draw, sent, stop } = printing();
  push(512);
  draw();
  push(256);
  jest.advanceTimersByTime(2_000);
  expect(sent).toEqual([]);
  draw();
  jest.advanceTimersByTime(1_000);
  expect(sent).toEqual([768]);
  stop();
});

test("explicit repaint credit is immediate and detaching cancels the pending tail", () => {
  const { push, draw, credit, sent, stop } = printing();
  push(50);
  draw();
  expect(sent).toEqual([]);
  credit.add(120);
  credit.flush();
  expect(sent).toEqual([170]);
  push(60);
  draw();
  stop();
  jest.advanceTimersByTime(2_000);
  expect(sent).toEqual([170]);
});
