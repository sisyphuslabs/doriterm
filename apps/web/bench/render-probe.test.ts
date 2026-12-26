import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { installRenderProbe, recording } from "./render-probe.ts";

// Playwright sends just these two functions to the page. Run them that way, with a frame clock we can advance.
function page() {
  const queue = new Map<number, FrameRequestCallback>();
  let handle = 0;
  type Observe = (list: { getEntries(): { duration: number }[] }) => void;
  let observe: Observe | undefined;
  const window: {
    benchPaneText?: (address: string) => string;
    __dorifaceTerminalScreens?: Record<string, () => string>;
  } = {};
  const record: typeof recording = runInNewContext(`(${installRenderProbe})(); (${recording})`, {
    window,
    document: {
      querySelector: (selector: string) => (selector === '[data-terminal="pane"]' ? { textContent: "row" } : null),
    },
    requestAnimationFrame(callback: FrameRequestCallback) {
      queue.set(handle, callback);
      return handle++;
    },
    cancelAnimationFrame: (id: number) => queue.delete(id),
    PerformanceObserver: class {
      readonly callback: Observe;
      constructor(callback: Observe) {
        this.callback = callback;
      }
      observe({ type }: { type: string }) {
        if (type === "longtask") observe = this.callback;
      }
    },
  });
  return {
    window,
    record,
    pending: () => queue.size,
    paint(stamp: number) {
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(stamp);
    },
    tasks: (...durations: number[]) => observe?.({ getEntries: () => durations.map((duration) => ({ duration })) }),
  };
}

test("no frame callback before recording or after a stop, including handle zero", () => {
  const { record, pending } = page();
  expect(pending()).toBe(0);
  record(true);
  expect(pending()).toBe(1);
  expect(record(false).frames).toEqual([]);
  expect(pending()).toBe(0);
});

test("a repeated start clears samples but never doubles the first or subsequent frames", () => {
  const { record, paint, pending, tasks } = page();
  record(true);
  paint(0);
  expect(record(false).frames).toEqual([0]);
  record(true);
  paint(4);
  tasks(51);
  record(true);
  expect(pending()).toBe(1);
  paint(21);
  paint(37);
  tasks(55, 88);
  const stopped = record(false);
  expect(pending()).toBe(0);
  expect(stopped).toEqual({ frames: [21, 37], longTasks: [55, 88] });
  paint(53);
  tasks(62);
  expect(record(false)).toEqual(stopped);
  record(true);
  paint(78);
  expect(record(false)).toEqual({ frames: [78], longTasks: [] });
  expect(stopped).toEqual({ frames: [21, 37], longTasks: [55, 88] });
});

test("pane text still includes DOM rows and registered terminal screens while the sampler is off", () => {
  const { window } = page();
  expect(window.benchPaneText?.("pane")).toBe("row");
  const screens = window["__dorifaceTerminalScreens"];
  if (!screens) throw new Error("missing terminal screen registry");
  screens["pane"] = () => "core";
  expect(window.benchPaneText?.("pane")).toBe("row\ncore");
});
