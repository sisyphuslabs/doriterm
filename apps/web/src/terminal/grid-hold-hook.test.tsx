import { afterEach, expect, test } from "bun:test";
import type { WTerm } from "@wterm/react";
import { act, createElement, Fragment, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type HoldSignal, useGridHold } from "./grid-hold.ts";
import type { HostSize } from "./host-size.ts";

/**
 * A move pins every terminal it holds in two passes: each terminal reads its box and its painted background before any
 * terminal's pin is written, so the page is styled and laid out once for the move, not again for each terminal whose
 * read came after another's write.
 */

const globals = ["IS_REACT_ACT_ENVIRONMENT", "window", "document", "ResizeObserver", "getComputedStyle"] as const;
const view = { HTMLIFrameElement: function NoFrame() {} };
let root: Root | null = null;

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
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
  } as unknown as Element;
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
  root = createRoot(container);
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
