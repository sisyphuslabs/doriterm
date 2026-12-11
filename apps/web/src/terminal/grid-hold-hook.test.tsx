import { afterEach, expect, test } from "bun:test";
import type { WTerm } from "@wterm/react";
import { act, createElement, Fragment, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type HoldSignal, useGridHold } from "./grid-hold.ts";
import type { HostSize } from "./host-size.ts";

/**
 * A move pins every terminal it holds in two passes: each terminal reads its box and its painted background before any
 * terminal's pin is written, so the page is styled and laid out once for the move, not again for each terminal whose
 * read came after another's write. A settle gives the host the size the grid fits the box it has then, even when its
 * frame comes before the one that reports that box.
 */

const globals = [
  "IS_REACT_ACT_ENVIRONMENT",
  "window",
  "document",
  "ResizeObserver",
  "getComputedStyle",
  "requestAnimationFrame",
] as const;
const view = { HTMLIFrameElement: function NoFrame() {} };
let root: Root | null = null;

/** The node React renders into: the hook draws nothing, so an element-shaped object is enough. */
function containerOf(defaultView: object): Element {
  return {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView },
  } as unknown as Element;
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  for (const key of globals) Reflect.deleteProperty(globalThis, key);
});

test("a move reads the box and background of every terminal it holds before it pins any of them", async () => {
  const elements = [0, 1, 2].map(() => ({
    style: {} as Record<string, string>,
    getBoundingClientRect: (): DOMRect => {
      read();
      return { width: 400, height: 300 } as DOMRect;
    },
  }));
  /** For each read a pin made: whether some terminal was already pinned when it made it. */
  const readsAfterAPin: boolean[] = [];
  const read = (): void => void readsAfterAPin.push(elements.some(({ style }) => (style["minWidth"] ?? "") !== ""));
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: view,
    document: { activeElement: null },
    // Reports nothing: each pin measures its terminal, as one that mounts mid-move does.
    ResizeObserver: class {
      observe(): void {}
      disconnect(): void {}
    },
    getComputedStyle: () => {
      read();
      return { backgroundColor: "rgb(30, 30, 30)" };
    },
  });
  const listeners = new Set<() => void>();
  let moving = false;
  const signals: readonly HoldSignal[] = [
    {
      kind: "span",
      live: true,
      active: () => moving,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
  ];
  const host = { hold() {}, release() {} } as unknown as HostSize;
  const stream = { current: null };
  const terminals = elements.map((element) => ({ element }) as unknown as WTerm);
  const panes = elements.map(() => ({ current: { style: {} } }) as unknown as RefObject<HTMLDivElement | null>);
  function Terminal({ index }: { readonly index: number }): null {
    // Networked terminals: a live move pins their grids, as every move pins one that does not follow it.
    useGridHold(terminals[index] ?? null, {
      pane: panes[index] ?? { current: null },
      host,
      stream,
      signals,
      local: false,
    });
    return null;
  }
  root = createRoot(containerOf(view));
  await act(async () =>
    root?.render(
      createElement(Fragment, null, ...elements.map((_, index) => createElement(Terminal, { key: index, index }))),
    ),
  );

  await act(async () => {
    moving = true;
    for (const listener of listeners) listener();
  });

  expect(readsAfterAPin).toEqual([false, false, false, false, false, false]);
  expect(elements.map(({ style }) => [style["minWidth"], style["maxHeight"]])).toEqual([
    ["400px", "300px"],
    ["400px", "300px"],
    ["400px", "300px"],
  ]);
});

test("a settle whose frame comes before its box is reported fits the grid to that box first, then gives the host its size", async () => {
  const box = { width: 400, height: 300 };
  const element = {
    style: {} as Record<string, string>,
    get offsetWidth() {
      return box.width;
    },
    get offsetHeight() {
      return box.height;
    },
    getBoundingClientRect: (): DOMRect => ({ width: box.width, height: box.height }) as DOMRect,
  };
  const reports: ((entries: readonly ResizeObserverEntry[]) => void)[] = [];
  /** The element's observer reports the box it has now, as the frame that changes the box does in a browser. */
  const report = (): void => {
    const entry = {
      borderBoxSize: [{ inlineSize: box.width, blockSize: box.height }],
    } as unknown as ResizeObserverEntry;
    for (const each of reports) each([entry]);
  };
  const frames: FrameRequestCallback[] = [];
  const nextFrame = (): void => frames.shift()?.(0);
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: view,
    document: { activeElement: null },
    ResizeObserver: class {
      constructor(onReport: (entries: readonly ResizeObserverEntry[]) => void) {
        reports.push(onReport);
      }
      observe(): void {}
      disconnect(): void {}
    },
    getComputedStyle: () => ({ backgroundColor: "rgb(30, 30, 30)" }),
    requestAnimationFrame: (run: FrameRequestCallback) => frames.push(run),
  });
  const calls: string[] = [];
  const wt = {
    element,
    autoResize: true,
    fit: () => void calls.push(`fit ${box.width}`),
    set liveResize(on: boolean) {
      calls.push(on ? "live on" : "live off");
    },
  } as unknown as WTerm;
  const host = {
    hold: () => void calls.push("hold"),
    release: () => void calls.push("release"),
  } as unknown as HostSize;
  const stream = { current: null };
  const pane = { current: { style: {} } } as unknown as RefObject<HTMLDivElement | null>;
  const listeners = new Set<() => void>();
  let moving = false;
  const signals: readonly HoldSignal[] = [
    {
      kind: "span",
      live: true,
      active: () => moving,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
  ];
  function Terminal(): null {
    // A networked terminal: the move pins its grid, as a window's resize pins any terminal's.
    useGridHold(wt, { pane, host, stream, signals, local: false });
    return null;
  }
  root = createRoot(containerOf(view));
  await act(async () => root?.render(createElement(Terminal)));
  /** A move that leaves the element `width` wide, its new box reported between the unpin and the settle, or not. */
  const move = async (width: number, reported: boolean): Promise<void> => {
    await act(async () => {
      moving = true;
      for (const listener of listeners) listener();
    });
    await act(async () => {
      moving = false;
      for (const listener of listeners) listener();
      box.width = width;
      nextFrame();
      if (reported) report();
      nextFrame();
    });
  };
  report();

  await move(360, false);
  expect(calls).toEqual(["hold", "live on", "live off", "fit 360", "release"]);

  calls.length = 0;
  await move(320, true);
  expect(calls).toEqual(["hold", "live on", "live off", "release"]);
});
