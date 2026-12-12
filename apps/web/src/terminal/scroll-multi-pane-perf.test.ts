import { PredictorView } from "./prediction-view.ts";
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

  test("terminal-scroll invalidates cached rowHeight on inline cell-height/style change without resize (#3611)", () => {
    let rowHeightVal = 20;
    let cellHeightProp = "20px";
    let rectReads = 0;
    let styleReads = 0;
    const fakeRow = {
      getBoundingClientRect: () => {
        rectReads += 1;
        return { height: rowHeightVal };
      },
    };
    const fakeElement = {
      querySelector: () => fakeRow,
      style: {
        getPropertyValue: (name: string) => (name === "--term-cell-height" ? cellHeightProp : "8px"),
        fontSize: "14px",
        lineHeight: "1.2",
      },
      className: "wterm",
      offsetWidth: 800,
      scrollTop: 4000,
      scrollHeight: 4400,
      clientHeight: 400,
    };
    const fakeWt = {
      element: fakeElement,
      bridge: { getScrollbackCount: () => 200, usingAltScreen: () => false },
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
    const store = createTerminalScrollStore((run) => {
      pending.push(run);
      return () => undefined;
    });
    const flushAll = () => {
      while (pending.length > 0) pending.shift()?.();
    };
    try {
      store.resized(fakeWt as never);
      flushAll();
      expect(store.snapshot().view?.box.rowHeight).toBe(20);
      expect(rectReads).toBe(1);
      rowHeightVal = 24;
      cellHeightProp = "24px";
      store.read(fakeWt as never);
      flushAll();
      expect(store.snapshot().view?.box.rowHeight).toBe(24);
      expect(rectReads).toBe(2);
      expect(styleReads).toBe(2);
    } finally {
      (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = origGetComputedStyle;
    }
  });

  test("PredictorView.refresh() resyncs scrolledAway after returning from mode never (#3611)", () => {
    let mode: "never" | "always" = "always";
    let scrollTop = 400;
    let cursorCol = 0;
    const rowCells = new Map<number, number>();
    const listeners = new Map<string, (e: Event) => void>();
    const fakeElement = {
      scrollHeight: 800,
      clientHeight: 400,
      get scrollTop() {
        return scrollTop;
      },
      addEventListener: (name: string, fn: (e: Event) => void) => {
        listeners.set(name, fn);
      },
      removeEventListener: (name: string) => {
        listeners.delete(name);
      },
    };
    const fakeWt = {
      element: fakeElement,
      bridge: {
        getCursor: () => ({ row: 0, col: cursorCol, visible: true }),
        getCell: (_row: number, col: number) => ({ char: rowCells.get(col) ?? 32 }),
        getCols: () => 80,
        getRows: () => 24,
        usingAltScreen: () => false,
      },
      write: (data: string) => {
        for (const ch of data) {
          rowCells.set(cursorCol, ch.codePointAt(0) ?? 32);
          cursorCol += 1;
        }
      },
    };
    const origRaf = globalThis.requestAnimationFrame;
    const origCaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => undefined;
    try {
      const view = new PredictorView(fakeWt as never, { linkReady: () => true, mode: () => mode });
      // Confirm initial echo so epoch is open for visible predictions, then predict "b".
      view.typed("a");
      fakeWt.write("a");
      view.typed("b");
      expect(view.visible().map((c) => c.text)).toEqual(["b"]);

      // Scroll away while mode is "always" -> hides predictions.
      scrollTop = 0;
      listeners.get("scroll")?.({} as Event);
      expect(view.visible()).toEqual([]);

      // Switch to "never" and scroll back to bottom (scroll listener skips DOM reads while off).
      mode = "never";
      view.refresh();
      scrollTop = 400;
      listeners.get("scroll")?.({} as Event);

      // Returning to "always" + refresh() must resync scrolledAway=false so "b" shows immediately.
      mode = "always";
      view.refresh();
      expect(view.visible().map((c) => c.text)).toEqual(["b"]);
      view.dispose();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCaf;
    }
  });
});
