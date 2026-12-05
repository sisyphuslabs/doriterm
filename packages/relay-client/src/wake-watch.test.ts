import { describe, expect, test } from "bun:test";
import { WAKE_PROBE_MS, WAKE_TICK_MS, type WakeClock, watchWake } from "./wake-watch.ts";
import { PING, PONG } from "./wire/index.ts";

interface Timer {
  at: number;
  readonly every: number | undefined;
  readonly fire: () => void;
}

/**
 * Fake time for the wake watch. `advance` runs time forward and fires what falls due on the way. `stall` moves the clocks
 * without firing anything, as a process stopped or a machine asleep; the overdue timers fire once on the next `advance`,
 * as a resumed event loop runs them. `setWall` moves only the wall clock, as NTP or a manual change does.
 */
class FakeClock implements WakeClock {
  #wall = 1_700_000_000_000;
  #mono = 0;
  readonly #timers = new Set<Timer>();

  wall = (): number => this.#wall;
  mono = (): number => this.#mono;

  every(ms: number, tick: () => void): () => void {
    return this.#add({ at: this.#mono + ms, every: ms, fire: tick });
  }

  after(ms: number, fire: () => void): () => void {
    return this.#add({ at: this.#mono + ms, every: undefined, fire });
  }

  advance(ms: number): void {
    const end = this.#mono + ms;
    for (let next = this.#due(end); next !== undefined; next = this.#due(end)) {
      this.#move(Math.max(next.at, this.#mono) - this.#mono);
      if (next.every === undefined) this.#timers.delete(next);
      else next.at = this.#mono + next.every;
      next.fire();
    }
    this.#move(end - this.#mono);
  }

  stall(ms: number, clocks: { readonly mono: boolean }): void {
    this.#wall += ms;
    if (clocks.mono) this.#mono += ms;
  }

  setWall(by: number): void {
    this.#wall += by;
  }

  #move(ms: number): void {
    this.#wall += ms;
    this.#mono += ms;
  }

  #due(end: number): Timer | undefined {
    let first: Timer | undefined;
    for (const timer of this.#timers)
      if (timer.at <= end && (first === undefined || timer.at < first.at)) first = timer;
    return first;
  }

  #add(timer: Timer): () => void {
    this.#timers.add(timer);
    return () => void this.#timers.delete(timer);
  }
}

/** A relay socket that records its sends; `answer` makes the relay answer each `ping` with `pong` at once. */
class FakeSocket extends EventTarget {
  readyState: WebSocket["readyState"] = 1;
  readonly sent: unknown[] = [];
  answer = true;

  send(data: unknown): void {
    this.sent.push(data);
    if (this.answer && data === PING) this.dispatchEvent(new MessageEvent("message", { data: PONG }));
  }

  close(): void {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
}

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
