import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { WTerm } from "@wterm/dom";
import { GhosttyCore } from "@wterm/ghostty";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { PredictorView } from "./prediction-view.ts";
import { createTerminalScrollStore } from "./terminal-scroll-store.ts";
import { attachWheelScroll } from "./use-wheel-scroll.ts";

let grid: GhosttyCore;
let mounted: WTerm | undefined;

beforeEach(async () => {
  // Load the bundled WASM before the DOM replaces Bun's file-capable fetch.
  grid = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  grid.init(80, 20);
  GlobalRegistrator.register();
});
afterEach(async () => {
  mounted?.destroy();
  mounted = undefined;
  grid.dispose();
  await GlobalRegistrator.unregister();
});

/** Real terminal and events, with explicit layout metrics since the test DOM does not lay out text. */
function pane(scrollHeight = 4400) {
  const element = document.createElement("div");
  const terminal = new WTerm(element, { cols: 80, rows: 20 });
  mounted = terminal;
  terminal.bridge = grid;
  terminal.write = (data) => {
    if (typeof data === "string") grid.writeString(data);
    else grid.writeRaw(data);
  };
  const row = document.createElement("div");
  row.className = "term-row";
  element.append(row);
  element.style.padding = "4px 8px";
  element.style.setProperty("--term-cell-width", "8px");
  element.style.setProperty("--term-cell-height", "20px");
  Object.defineProperties(element, {
    offsetWidth: { value: 800 },
    scrollHeight: { value: scrollHeight },
    clientHeight: { value: 400 },
  });
  element.scrollTop = scrollHeight - 400;
  const rect = spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 20));
  return { terminal, element, rect };
}

function measuredPane() {
  const fixture = pane();
  fixture.terminal.write("x\r\n".repeat(219));
  const pending: (() => void)[] = [];
  const store = createTerminalScrollStore((run) => {
    pending.push(run);
    return () => undefined;
  });
  const flush = () => {
    while (pending.length > 0) pending.shift()?.();
  };
  return { ...fixture, store, flush };
}

describe("scroll & multi-pane agent output performance (#3611)", () => {
  test("terminal-scroll caches static geometry across output/scroll reads and skips unchanged listener notifications", () => {
    const { terminal, element, rect, store, flush } = measuredPane();
    const style = spyOn(globalThis, "getComputedStyle");
    let notifications = 0;
    const leave = store.subscribe(() => {
      notifications += 1;
    });
    try {
      store.resized(terminal);
      flush();
      expect(store.snapshot().view?.box.scrollback).toBe(200);
      expect(rect).toHaveBeenCalledTimes(1);
      expect(style).toHaveBeenCalledTimes(1);
      expect(notifications).toBe(1);
      for (let i = 0; i < 10; i++) {
        store.wrote(terminal);
        flush();
      }
      expect(rect).toHaveBeenCalledTimes(1);
      expect(style).toHaveBeenCalledTimes(1);
      expect(notifications).toBe(1);
      element.scrollTop = 300;
      store.read(terminal);
      flush();
      expect(rect).toHaveBeenCalledTimes(1);
      expect(style).toHaveBeenCalledTimes(1);
      expect(notifications).toBe(2);
      store.resized(terminal);
      flush();
      expect(rect).toHaveBeenCalledTimes(2);
      expect(style).toHaveBeenCalledTimes(2);
    } finally {
      leave();
      style.mockRestore();
    }
  });

  test("attachWheelScroll caches DOM_DELTA_LINE row height and avoids read-after-write scrollTop reflow", () => {
    const { terminal, element, rect } = pane(4000);
    let reads = 0;
    let writes = 0;
    let top = 500;
    Object.defineProperty(element, "scrollTop", {
      get() {
        reads++;
        return top;
      },
      set(value: number) {
        writes++;
        top = value;
      },
    });
    const detach = attachWheelScroll(terminal, 1.5, false);
    try {
      reads = 0;
      for (let i = 0; i < 5; i++) {
        const wheel = new WheelEvent("wheel", { deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: -1, cancelable: true });
        element.dispatchEvent(wheel);
        expect(wheel.defaultPrevented).toBe(true);
      }
      expect(rect).toHaveBeenCalledTimes(1);
      expect(writes).toBe(5);
      expect(reads).toBe(5);
      expect(top).toBe(500 - 5 * 30);
    } finally {
      detach();
    }
  });

  test("terminal-scroll invalidates cached rowHeight on inline cell-height/style change without resize (#3611)", () => {
    const { terminal, element, rect, store, flush } = measuredPane();
    const style = spyOn(globalThis, "getComputedStyle");
    try {
      store.resized(terminal);
      flush();
      expect(store.snapshot().view?.box.rowHeight).toBe(20);
      expect(rect).toHaveBeenCalledTimes(1);
      rect.mockReturnValue(new DOMRect(0, 0, 800, 24));
      element.style.setProperty("--term-cell-height", "24px");
      store.read(terminal);
      flush();
      expect(store.snapshot().view?.box.rowHeight).toBe(24);
      expect(rect).toHaveBeenCalledTimes(2);
      expect(style).toHaveBeenCalledTimes(2);
    } finally {
      style.mockRestore();
    }
  });

  test("PredictorView.refresh() resyncs scrolledAway after returning from mode never (#3611)", () => {
    let mode: "never" | "always" = "always";
    const { terminal, element } = pane(800);
    const view = new PredictorView(terminal, { linkReady: () => true, mode: () => mode });
    try {
      view.typed("a");
      terminal.write("a");
      view.typed("b");
      expect(view.visible().map((cell) => cell.text)).toEqual(["b"]);
      terminal.scrollViewTo(0);
      element.dispatchEvent(new Event("scroll"));
      expect(view.visible()).toEqual([]);
      mode = "never";
      view.refresh();
      terminal.scrollViewTo(400);
      element.dispatchEvent(new Event("scroll"));
      mode = "always";
      view.refresh();
      expect(view.visible().map((cell) => cell.text)).toEqual(["b"]);
    } finally {
      view.dispose();
    }
  });
});
