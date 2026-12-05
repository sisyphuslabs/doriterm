import { describe, expect, test } from "bun:test";
import { FakeClock, FakeSocket } from "./wake-fakes.test-support.ts";
import { WAKE_PROBE_MS, WAKE_TICK_MS, watchWake } from "./wake-watch.ts";
import { PING } from "./wire/index.ts";

function watched(): { clock: FakeClock; ws: FakeSocket; lost: string[] } {
  const clock = new FakeClock();
  const ws = new FakeSocket();
  const lost: string[] = [];
  watchWake(ws, (reason) => lost.push(reason), clock);
  return { clock, ws, lost };
}

describe("watchWake", () => {
  test("a link that never sleeps sends nothing and is never dropped", () => {
    const { clock, ws, lost } = watched();
    clock.advance(10 * 60_000);
    expect(ws.sent).toEqual([]);
    expect(lost).toEqual([]);
  });

  test("a late tick under 10 s is no sleep: nothing is sent", () => {
    const { clock, ws, lost } = watched();
    clock.advance(WAKE_TICK_MS);
    clock.stall(8_000, { mono: true });
    clock.advance(WAKE_TICK_MS * 5);
    expect(ws.sent).toEqual([]);
    expect(lost).toEqual([]);
  });

  test("a wall-clock change without sleep sends one ping, and the answered link is kept", () => {
    const { clock, ws, lost } = watched();
    clock.advance(WAKE_TICK_MS);
    clock.setWall(60 * 60_000);
    clock.advance(WAKE_TICK_MS);
    clock.advance(WAKE_PROBE_MS);
    clock.setWall(-2 * 60 * 60_000);
    clock.advance(WAKE_TICK_MS);
    clock.advance(60_000);
    expect(ws.sent).toEqual([PING, PING]);
    expect(lost).toEqual([]);
  });

  test("a short sleep sends one ping and keeps a link the relay answers", () => {
    const { clock, ws, lost } = watched();
    clock.advance(WAKE_TICK_MS);
    clock.stall(60_000, { mono: true });
    clock.advance(WAKE_PROBE_MS * 10);
    expect(ws.sent).toEqual([PING]);
    expect(lost).toEqual([]);
  });

  test("a short sleep whose ping goes unanswered drops the link 3 s after the wake", () => {
    const { clock, ws, lost } = watched();
    clock.advance(WAKE_TICK_MS);
    ws.answer = false;
    clock.stall(15_000, { mono: true });
    clock.advance(0);
    expect(ws.sent).toEqual([PING]);
    clock.advance(WAKE_PROBE_MS - 1);
    expect(lost).toEqual([]);
    clock.advance(1);
    expect(lost).toEqual(["no answer from the relay within 3 s of waking"]);
    clock.advance(60_000);
    expect(ws.sent).toEqual([PING]);
    expect(lost).toHaveLength(1);
  });

  test("a suspend that stopped the monotonic clock and moved the wall clock is probed the same way", () => {
    const { clock, ws, lost } = watched();
    clock.advance(WAKE_TICK_MS);
    ws.answer = false;
    clock.stall(5 * 60_000, { mono: false });
    clock.advance(WAKE_TICK_MS);
    expect(ws.sent).toEqual([PING]);
    clock.advance(WAKE_PROBE_MS);
    expect(lost).toEqual(["no answer from the relay within 3 s of waking"]);
  });

  test("a second sleep within 3 s of an answered wake is probed again and dropped when unanswered", () => {
    const { clock, ws, lost } = watched();
    clock.advance(WAKE_TICK_MS);
    clock.stall(15_000, { mono: true });
    clock.advance(0);
    expect(ws.sent).toEqual([PING]);
    ws.answer = false;
    clock.stall(15_000, { mono: true });
    clock.advance(0);
    expect(ws.sent).toEqual([PING, PING]);
    clock.advance(WAKE_PROBE_MS);
    expect(lost).toEqual(["no answer from the relay within 3 s of waking"]);
  });

  test("a sleep past the relay's 90 s reap drops the link at once, with no ping", () => {
    const { clock, ws, lost } = watched();
    clock.advance(WAKE_TICK_MS);
    clock.stall(2 * 60_000, { mono: true });
    clock.advance(0);
    expect(ws.sent).toEqual([]);
    expect(lost).toEqual(["slept 118 s, past the relay's 90 s reap"]);
  });

  test("a closed socket stops the watch", () => {
    const { clock, ws, lost } = watched();
    ws.close();
    clock.stall(2 * 60_000, { mono: true });
    clock.advance(60_000);
    expect(lost).toEqual([]);
  });

  test("the returned stop ends the watch", () => {
    const clock = new FakeClock();
    const ws = new FakeSocket();
    const lost: string[] = [];
    const stop = watchWake(ws, (reason) => lost.push(reason), clock);
    stop();
    clock.stall(2 * 60_000, { mono: true });
    clock.advance(60_000);
    expect(lost).toEqual([]);
  });
});
