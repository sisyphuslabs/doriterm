export interface FakeTimer {
  readonly id: number;
  readonly fireAt: number;
  readonly callback: () => void;
  cancelled: boolean;
}

/** A hand-driven clock for timer code: `advance` fires due timers in order and lets each delivery settle. */
export class VirtualClock {
  nowMs = 0;
  readonly timers: FakeTimer[] = [];
  #nextId = 1;

  readonly now = (): number => this.nowMs;

  readonly schedule = (callback: () => void, delayMs: number): FakeTimer => {
    const timer: FakeTimer = {
      id: this.#nextId++,
      fireAt: this.nowMs + Math.max(0, delayMs),
      callback,
      cancelled: false,
    };
    this.timers.push(timer);
    return timer;
  };

  readonly cancel = (timer: FakeTimer): void => {
    timer.cancelled = true;
  };

  activeTimers(): number {
    return this.timers.filter((timer) => !timer.cancelled).length;
  }

  async advance(ms: number): Promise<void> {
    const target = this.nowMs + ms;
    const step = async (): Promise<void> => {
      const next = this.timers
        .filter((timer) => !timer.cancelled && timer.fireAt <= target)
        .toSorted((a, b) => a.fireAt - b.fireAt || a.id - b.id)[0];
      if (next === undefined) return;
      next.cancelled = true;
      this.nowMs = next.fireAt;
      next.callback();
      await Promise.resolve();
      await Promise.resolve();
      return step();
    };
    await step();
    this.nowMs = target;
  }
}
