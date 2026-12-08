import { describe, expect, test } from "bun:test";
import { createTerminalScrollStore } from "./terminal-scroll.tsx";
import { attachWheelScroll } from "./use-wheel-scroll.ts";

describe("scroll & multi-pane agent output performance (#3611)", () => {
  test("terminal-scroll caches static geometry across output/scroll reads and skips unchanged listener notifications", () => {
    let rectReads = 0;
    let styleReads = 0;
    let scrollTop = 4000;
    const scrollback = 200;
    const fakeRow = { getBoundingClientRect: () => ({ height: ((rectReads += 1), 20) }) };
    const fakeElement = {
      querySelector: () => fakeRow,
      style: { getPropertyValue: () => "8px" },
      offsetWidth: 800,
      get scrollTop() {
        return scrollTop;
      },
      scrollHeight: 4400,
      clientHeight: 400,
    };
    const fakeWt = {
      element: fakeElement,
      bridge: { getScrollbackCount: () => scrollback, usingAltScreen: () => false },
      cols: 80,
      rows: 20,
    };
    const origGetComputedStyle = globalThis.getComputedStyle;
    (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = () => {
      styleReads += 1;
      return {
        borderLeftWidth: "0px",
        paddingLeft: "8px",
        paddingRight: "8px",
        paddingTop: "4px",
        paddingBottom: "4px",
      };
    };
    const pending: (() => void)[] = [];
    const schedule = (run: () => void) => {
      pending.push(run);
      return () => undefined;
    };
    const flushAll = () => {
      while (pending.length > 0) pending.shift()?.();
    };
    try {
      const store = createTerminalScrollStore(schedule);
      let notifications = 0;
      store.subscribe(() => {
        notifications += 1;
      });
      store.resized(fakeWt as never);
      flushAll();
      expect(rectReads).toBe(1);
      expect(styleReads).toBe(1);
      expect(notifications).toBe(1);
      for (let i = 0; i < 10; i++) {
        store.wrote(fakeWt as never);
        flushAll();
      }
      expect(rectReads).toBe(1);
      expect(styleReads).toBe(1);
      expect(notifications).toBe(1);
      scrollTop = 300;
      store.read(fakeWt as never);
      flushAll();
      expect(rectReads).toBe(1);
      expect(styleReads).toBe(1);
      expect(notifications).toBe(2);
      store.resized(fakeWt as never);
      flushAll();
      expect(rectReads).toBe(2);
      expect(styleReads).toBe(2);
    } finally {
      (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = origGetComputedStyle;
    }
  });

  test("attachWheelScroll caches DOM_DELTA_LINE row height and avoids read-after-write scrollTop reflow", () => {
    let rectReads = 0;
    let scrollTopReads = 0;
    let scrollTopWrites = 0;
    let scrollTopValue = 500;
    const listeners = new Map<string, (event: WheelEvent) => void>();
    const fakeRow = { getBoundingClientRect: () => ({ height: ((rectReads += 1), 20) }) };
    const fakeElement = {
      querySelector: () => fakeRow,
      scrollHeight: 4000,
      clientHeight: 400,
      get scrollTop() {
        scrollTopReads += 1;
        return scrollTopValue;
      },
      set scrollTop(v: number) {
        scrollTopWrites += 1;
        scrollTopValue = v;
      },
      addEventListener: (name: string, fn: (event: WheelEvent) => void) => {
        listeners.set(name, fn);
      },
      removeEventListener: (name: string) => {
        listeners.delete(name);
      },
    };
    const fakeWt = { element: fakeElement, bridge: { usingAltScreen: () => false } };
    const origWheelEvent = globalThis.WheelEvent;
    if (origWheelEvent === undefined)
      (globalThis as unknown as { WheelEvent: unknown }).WheelEvent = { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 };
    try {
      const detach = attachWheelScroll(fakeWt as never, 1.5, false);
      scrollTopReads = 0;
      const wheel = listeners.get("wheel");
      if (!wheel) throw new Error("expected wheel listener");
      for (let i = 0; i < 5; i++) {
        wheel({
          deltaMode: 1,
          deltaX: 0,
          deltaY: -1,
          defaultPrevented: false,
          cancelable: true,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
          preventDefault: () => undefined,
          stopImmediatePropagation: () => undefined,
        } as unknown as WheelEvent);
      }
      expect(rectReads).toBe(1);
      expect(scrollTopWrites).toBe(5);
      expect(scrollTopReads).toBe(5);
      expect(scrollTopValue).toBe(500 - 5 * 30);
      detach();
    } finally {
      if (origWheelEvent === undefined) Reflect.deleteProperty(globalThis, "WheelEvent");
    }
  });
});
