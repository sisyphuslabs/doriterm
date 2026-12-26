import { expect, test } from "bun:test";
import { IDLE_COALESCE_WINDOW_MS, INTERACTIVE_WINDOW_MS, OutputCoalescer } from "./output-coalescer.ts";
import { VirtualClock } from "./testing/virtual-clock.ts";

test("staggered idle streams on one uplink flush together without delaying input or mixing bytes", async () => {
  const clock = new VirtualClock();
  const idleWindow = { deadline: 0 };
  const writes: number[][] = [];
  const pipes = Array.from(
    { length: 6 },
    (_, index) =>
      new OutputCoalescer(
        (bytes) => {
          writes.push([clock.now(), index, ...bytes]);
        },
        { now: clock.now, schedule: clock.schedule, cancel: clock.cancel, idleWindow },
      ),
  );
  await clock.advance(INTERACTIVE_WINDOW_MS);
  const due = clock.now() + IDLE_COALESCE_WINDOW_MS;
  await pipes.reduce(async (previous, pipe, index) => {
    await previous;
    await pipe.push(Uint8Array.of(index));
    await clock.advance(10);
  }, Promise.resolve());
  pipes[4]?.markInput();
  pipes[5]?.destroy();
  expect(writes).toEqual([[clock.now(), 4, 4]]);
  await clock.advance(due - clock.now());
  expect(writes.slice(1)).toEqual([0, 1, 2, 3].map((index) => [due, index, index]));
  expect(clock.activeTimers()).toBe(0);
  const next = pipes[0];
  await next?.push(Uint8Array.of(7));
  await clock.advance(IDLE_COALESCE_WINDOW_MS - 1);
  expect(writes).toHaveLength(5);
  await clock.advance(1);
  expect(writes.at(-1)).toEqual([due + IDLE_COALESCE_WINDOW_MS, 0, 7]);
});
