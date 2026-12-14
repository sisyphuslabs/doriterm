import type { WakeClock } from "./wake-watch.ts";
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
export class FakeClock implements WakeClock {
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
export class FakeSocket extends EventTarget {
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
