import { describe, expect, test } from "bun:test";
import { readDeadline } from "./flow-control.ts";
import { FakeClock, FakeSocket } from "./wake-fakes.test-support.ts";
import { PONG } from "./wire/index.ts";

const SILENCE_MS = 75_000;

function deadline(): { clock: FakeClock; ws: FakeSocket; silent: number[] } {
  const clock = new FakeClock();
  const ws = new FakeSocket();
  const silent: number[] = [];
  readDeadline(ws, SILENCE_MS, () => silent.push(clock.mono()), clock);
  return { clock, ws, silent };
}

describe("readDeadline counts silence on the monotonic clock", () => {
  test("a forward wall-clock jump near the deadline does not close a link that keeps answering", () => {
    const { clock, ws, silent } = deadline();
    clock.advance(SILENCE_MS - 5_000);
    ws.dispatchEvent(new MessageEvent("message", { data: PONG }));
    clock.setWall(60 * 60_000);
    clock.advance(SILENCE_MS - 1);
    expect(silent).toEqual([]);
  });

  test("a backward wall-clock jump does not delay the silence it reports", () => {
    const { clock, silent } = deadline();
    clock.advance(10_000);
    clock.setWall(-60 * 60_000);
    clock.advance(SILENCE_MS - 10_000);
    expect(silent).toEqual([SILENCE_MS]);
  });

  test("silence is reported once, the full window after the last message", () => {
    const { clock, ws, silent } = deadline();
    clock.advance(30_000);
    ws.dispatchEvent(new MessageEvent("message", { data: PONG }));
    clock.advance(SILENCE_MS - 1);
    expect(silent).toEqual([]);
    clock.advance(1);
    expect(silent).toEqual([30_000 + SILENCE_MS]);
    clock.advance(10 * SILENCE_MS);
    expect(silent).toHaveLength(1);
  });
});
