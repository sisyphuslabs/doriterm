import { expect, test } from "bun:test";
import { APART_MS, Saver, SETTLE_MS } from "./saver.ts";

function saver() {
  const waits: { readonly run: () => void; readonly inMs: number; cancelled: boolean }[] = [];
  const page = { now: 0, leave: (): void => undefined };
  const saves: number[] = [];
  const made = new Saver(() => saves.push(page.now), {
    now: () => page.now,
    schedule: (run, inMs) => {
      const wait = { run, inMs, cancelled: false };
      waits.push(wait);
      return () => {
        wait.cancelled = true;
      };
    },
    leaving: (then) => {
      page.leave = then;
      return () => undefined;
    },
  });
  return { made, waits, page, saves };
}

test("a burst of changes is one save, and the next waits its turn", () => {
  const { made, waits, page, saves } = saver();
  for (let change = 0; change < 5; change += 1) made.changed();
  expect(waits.map(({ inMs }) => inMs)).toEqual([SETTLE_MS]);
  page.now = SETTLE_MS;
  waits[0]?.run();
  expect(saves).toEqual([SETTLE_MS]);
  made.changed();
  expect(waits[1]?.inMs).toBe(APART_MS);
});

test("a change of shape does not wait for the turn of a busy one", () => {
  const { made, waits, page, saves } = saver();
  made.changed();
  waits[0]?.run();
  made.changed();
  page.now = 100;
  made.changedShape();
  expect(waits.map(({ inMs, cancelled }) => [inMs, cancelled]).slice(1)).toEqual([
    [APART_MS, true],
    [SETTLE_MS, false],
  ]);
  made.changedShape();
  expect(waits).toHaveLength(3);
  waits[2]?.run();
  expect(saves).toEqual([0, 100]);
});

test("a page that is left saves what has changed at once, and nothing when nothing has", () => {
  const { made, waits, page, saves } = saver();
  page.leave();
  expect(saves).toEqual([]);
  made.changed();
  page.leave();
  expect(saves).toHaveLength(1);
  expect(waits[0]?.cancelled).toBe(true);
});
