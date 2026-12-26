import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { addProbe } from "../scripts/perf/page-probes.ts";

const dispose = (): Promise<void> => Promise.resolve();

/** Playwright sends the initializer alone to the page: here it runs over a frame queue and an observer the test drives. */
async function pageProbe() {
  const queue = new Map<number, FrameRequestCallback>();
  let next = 1;
  let observe: ((list: { getEntries(): { duration: number }[] }) => void) | undefined;
  const window = { addEventListener: () => undefined };
  await addProbe({
    addInitScript(script) {
      runInNewContext(`(${String(script)})()`, {
        window,
        document: {},
        requestAnimationFrame: (callback: FrameRequestCallback) => {
          queue.set(next, callback);
          return next++;
        },
        cancelAnimationFrame: (id: number) => queue.delete(id),
        PerformanceObserver: class {
          constructor(callback: typeof observe) {
            observe = callback;
          }
          observe(): void {}
        },
      });
      return Promise.resolve({ dispose, [Symbol.asyncDispose]: dispose });
    },
  });
  const probe: { recording: boolean; frames: number[]; longTasks: number[] } = Reflect.get(window, "benchProbe");
  return {
    probe,
    queue,
    paint(stamp: number) {
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(stamp);
    },
    task: (duration: number) => observe?.({ getEntries: () => [{ duration }] }),
  };
}

test("the desktop probe asks for frames only while it records (#4600)", async () => {
  const { probe, queue, paint, task } = await pageProbe();
  expect(queue.size).toBe(0);
  task(71);
  probe.recording = true;
  probe.recording = true;
  expect(queue.size).toBe(1);
  paint(0);
  paint(17);
  task(53);
  probe.recording = false;
  expect(queue.size).toBe(0);
  task(84);
  expect({ frames: probe.frames, longTasks: probe.longTasks }).toEqual({ frames: [0, 17], longTasks: [53] });
  probe.recording = true;
  paint(50);
  expect(probe.frames).toEqual([0, 17, 50]);
});
