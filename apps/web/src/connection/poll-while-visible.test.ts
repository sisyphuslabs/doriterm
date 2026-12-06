import { describe, expect, test } from "bun:test";
import { type Every, type PageSight, pollWhileVisible } from "./poll-while-visible.ts";

/** A page whose visibility the test sets, and a clock whose ticks the test runs. */
function rig(initial: DocumentVisibilityState = "visible") {
  const listeners = new Set<() => void>();
  const page: PageSight & { visibilityState: DocumentVisibilityState } = {
    visibilityState: initial,
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  };
  const running = new Set<() => void>();
  const clock: Every = (run) => {
    running.add(run);
    return () => running.delete(run);
  };
  let runs = 0;
  const stop = pollWhileVisible(() => (runs += 1), 5_000, page, clock);
  return {
    stop,
    runs: () => runs,
    tick: () => {
      for (const run of running) run();
    },
    booked: () => running.size,
    listening: () => listeners.size,
    show: (state: DocumentVisibilityState) => {
      page.visibilityState = state;
      for (const listener of listeners) listener();
    },
  };
}

describe("pollWhileVisible: reads while the page can be seen, and not while it is hidden", () => {
  test("a visible page runs at once and on every tick", () => {
    const poll = rig();
    expect(poll.runs()).toBe(1);
    poll.tick();
    poll.tick();
    expect(poll.runs()).toBe(3);
  });

  test("hiding the page stops the ticks; nothing runs while it is hidden", () => {
    const poll = rig();
    poll.show("hidden");
    expect(poll.booked()).toBe(0);
    poll.tick();
    expect(poll.runs()).toBe(1);
  });

  test("showing it again runs at once and books one clock again", () => {
    const poll = rig();
    poll.show("hidden");
    poll.show("visible");
    expect(poll.runs()).toBe(2);
    expect(poll.booked()).toBe(1);
    poll.tick();
    expect(poll.runs()).toBe(3);
  });

  test("a page hidden from the start runs nothing until it shows", () => {
    const poll = rig("hidden");
    expect([poll.runs(), poll.booked()]).toEqual([0, 0]);
    poll.show("visible");
    expect([poll.runs(), poll.booked()]).toEqual([1, 1]);
  });

  test("stop ends the clock and the listener", () => {
    const poll = rig();
    poll.stop();
    expect([poll.booked(), poll.listening()]).toEqual([0, 0]);
  });
});
