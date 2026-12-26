import { afterEach, beforeEach, expect, test } from "bun:test";
import type { WTerm } from "@wterm/react";
import { act, createElement, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type HoldSignal, useGridHold } from "./grid-hold.ts";
import type { HostSize } from "./host-size.ts";
import type { ResizeVeilState } from "./resize-veil-state.ts";

/**
 * The veil over a networked terminal held through a move (#3744), driven through the real useGridHold: it comes only
 * once the hold has lasted VEIL_TIMING's 120 ms, goes the moment the hold settles, starts its wait over for a hold that
 * starts again, tells nothing once its terminal is gone, and never shows on a local terminal. Timers and frames run on a
 * clock the test moves.
 */

const globals = [
  "IS_REACT_ACT_ENVIRONMENT",
  "window",
  "document",
  "ResizeObserver",
  "getComputedStyle",
  "setTimeout",
  "clearTimeout",
  "requestAnimationFrame",
] as const;
const saved = new Map<string, unknown>();
const view = { HTMLIFrameElement: function NoFrame() {} };
let root: Root | null = null;

/** Timers due at a time on the test's clock, and the animation frames asked for since the last flush. */
let now = 0;
let timers: { id: number; at: number; run: () => void }[] = [];
let frames: (() => void)[] = [];
let nextId = 1;

function advance(ms: number): void {
  const until = now + ms;
  for (;;) {
    const due = timers.filter((timer) => timer.at <= until).toSorted((a, b) => a.at - b.at)[0];
    if (due === undefined) break;
    timers = timers.filter((timer) => timer !== due);
    now = due.at;
    due.run();
  }
  now = until;
}

/**
 * Runs the frames asked for, and those they ask for in turn: a hold's unpin, then its release. Not until none is left: a
 * clock that another test file left running asks for one in every frame (line-clock.ts).
 */
function flushFrames(): void {
  for (let turn = 0; turn < 3; turn += 1) for (const run of frames.splice(0)) run();
}

beforeEach(() => {
  for (const key of globals) saved.set(key, Reflect.get(globalThis, key));
  now = 0;
  timers = [];
  frames = [];
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: view,
    document: { activeElement: null },
    ResizeObserver: class {
      observe(): void {}
      disconnect(): void {}
    },
    getComputedStyle: () => ({ backgroundColor: "rgb(30, 30, 30)" }),
    setTimeout: (run: () => void, ms = 0) => {
      const id = nextId++;
      timers.push({ id, at: now + ms, run });
      return id;
    },
    clearTimeout: (id: number | undefined) => {
      timers = timers.filter((timer) => timer.id !== id);
    },
    requestAnimationFrame: (run: () => void) => {
      frames.push(run);
      return frames.length;
    },
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  for (const key of globals) {
    const value = saved.get(key);
    if (value === undefined) Reflect.deleteProperty(globalThis, key);
    else Reflect.set(globalThis, key, value);
  }
});

/** One terminal with a move it holds through; `notified` counts the veil's changes its listener heard. */
async function mountTerminal(networked: boolean, live = false) {
  const element = {
    style: {} as Record<string, string>,
    getBoundingClientRect: (): DOMRect => ({ width: 400, height: 300 }) as DOMRect,
  };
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
      live,
      active: () => moving,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
  ];
  const host = { hold() {}, release() {} } as unknown as HostSize;
  const stream = { current: null };
  const terminal = { element } as unknown as WTerm;
  const pane = { current: { style: {} } } as unknown as RefObject<HTMLDivElement | null>;
  let veil: ResizeVeilState | null = null;
  function Terminal(): null {
    veil = useGridHold(terminal, pane, host, stream, signals, networked);
    return null;
  }
  root = createRoot(container);
  await act(async () => root?.render(createElement(Terminal)));
  if (veil === null) throw new Error("useGridHold returned no veil");
  const state: ResizeVeilState = veil;
  let notified = 0;
  state.subscribe(() => (notified += 1));
  const move = async (on: boolean): Promise<void> => {
    await act(async () => {
      moving = on;
      for (const listener of listeners) listener();
    });
    if (!on) flushFrames();
  };
  return { veil: state, move, notified: () => notified, pinned: () => (element.style["minWidth"] ?? "") !== "" };
}

const asksForEveryFrame = (): void => void requestAnimationFrame(asksForEveryFrame);

test("somebody else's frame that asks for the next one does not keep a settled hold from ending", async () => {
  const { move, pinned } = await mountTerminal(true);
  await move(true);
  asksForEveryFrame();
  await move(false);
  expect(pinned()).toBe(false);
});

test("a networked hold shows the veil once it has lasted 120 ms, and the settle takes it away at once", async () => {
  const { veil, move, notified } = await mountTerminal(true);
  await move(true);
  advance(119);
  expect(veil.shown()).toBe(false);
  advance(1);
  expect(veil.shown()).toBe(true);
  await move(false);
  expect(veil.shown()).toBe(false);
  expect(notified()).toBe(2);
});

test("a networked hold that settles before 120 ms never shows the veil", async () => {
  const { veil, move, notified } = await mountTerminal(true);
  await move(true);
  advance(100);
  await move(false);
  advance(1_000);
  expect(veil.shown()).toBe(false);
  expect(notified()).toBe(0);
});

test("a hold that starts again waits its own 120 ms, not what was left of the last one", async () => {
  const { veil, move } = await mountTerminal(true);
  await move(true);
  advance(100);
  await move(false);
  await move(true);
  advance(100);
  expect(veil.shown()).toBe(false);
  advance(20);
  expect(veil.shown()).toBe(true);
});

test("a terminal that goes while its veil waits is never told to show it", async () => {
  const { veil, move, notified } = await mountTerminal(true);
  await move(true);
  advance(50);
  await act(async () => root?.unmount());
  root = null;
  advance(1_000);
  expect(veil.shown()).toBe(false);
  expect(notified()).toBe(0);
});

test("through a live drag a local grid follows its box, unpinned and unveiled, and a networked one stays pinned under the veil (#3741)", async () => {
  const local = await mountTerminal(false, true);
  await local.move(true);
  advance(1_000);
  expect([local.pinned(), local.veil.shown()]).toEqual([false, false]);
  await local.move(false);
  await act(async () => root?.unmount());
  root = null;

  const networked = await mountTerminal(true, true);
  await networked.move(true);
  advance(120);
  expect([networked.pinned(), networked.veil.shown()]).toEqual([true, true]);
  await networked.move(false);
  expect([networked.pinned(), networked.veil.shown()]).toEqual([false, false]);
});

test("a local terminal held through the same move never shows the veil", async () => {
  const { veil, move, notified } = await mountTerminal(false);
  await move(true);
  advance(1_000);
  expect(veil.shown()).toBe(false);
  await move(false);
  expect(notified()).toBe(0);
});
