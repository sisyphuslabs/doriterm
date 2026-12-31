import { afterEach, expect, test } from "bun:test";
import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type GridSize, HostSize, type ViewGrid } from "./host-size.ts";
import { useInUseReclaim } from "./use-size-reclaim.ts";

/**
 * A desk pane whose first attach was answered while it was not in use draws another viewer's wider grid shrunk to fit
 * (pty-fit-scale.ts). Its window gaining focus while it is the focused pane, or a press anywhere in the app, takes its own size
 * back; a pane that is not the focused one, and a phone only watching, keep drawing at the pty's grid (#3594, #3406).
 */

const globals = ["IS_REACT_ACT_ENVIRONMENT", "window", "document"] as const;
const page = { HTMLIFrameElement: function NoFrame() {} };
let root: Root | null = null;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  for (const key of globals) Reflect.deleteProperty(globalThis, key);
});

/** A grid whose box fits `box`, as wterm's does while `autoResize` is on. */
function grid(box: GridSize): ViewGrid {
  const view = {
    autoResize: true,
    cols: 80,
    rows: 24,
    resize(cols: number, rows: number) {
      view.cols = cols;
      view.rows = rows;
    },
    fit() {
      view.resize(box.cols, box.rows);
    },
  };
  return view;
}

/** A pane drawing another viewer's wider grid: its first attach was answered at 137 columns while it was not in use. */
async function followingPane(touch: boolean, focused: boolean) {
  const host = new EventTarget();
  const element = Object.assign(new EventTarget(), { ownerDocument: { defaultView: host } });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: page, document: { activeElement: null } });
  const frames: string[] = [];
  const sized = {
    resize: (cols: number, rows: number) => (frames.push(`resize ${cols}x${rows}`), true),
    focus: (gained: boolean) => (frames.push(`focus ${gained}`), true),
  };
  const stream = { current: sized as unknown as TerminalStream };
  const hostSize = new HostSize(touch);
  const box = grid({ cols: 89, rows: 40 });
  const asked = hostSize.asks(box);
  hostSize.attached(sized, box, { asked, size: { cols: 137, rows: 40 }, reattach: null });
  const isFocused = { current: focused };
  const wt = { element } as unknown as WTerm;
  function Pane(): null {
    useInUseReclaim(wt, stream, hostSize, isFocused);
    return null;
  }
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: page },
  } as unknown as Element;
  root = createRoot(container);
  await act(async () => root?.render(createElement(Pane)));
  expect(hostSize.followingPty).toBe(true);
  return { host, sized, hostSize, box, frames, isFocused };
}

/** A press in the app, once the app has acted on it. */
async function press(host: EventTarget, acts?: () => void): Promise<void> {
  host.dispatchEvent(new Event("click"));
  acts?.();
  await Promise.resolve();
}

test("the focused pane takes its own size back when its window gains focus", async () => {
  const { host, hostSize, box, frames } = await followingPane(false, true);
  host.dispatchEvent(new Event("focus"));
  expect(hostSize.followingPty).toBe(false);
  expect([box.autoResize, box.cols, box.rows]).toEqual([true, 89, 40]);
  // The size alone: the keyboard is not in the terminal, so its program hears of no focus.
  expect(frames).toEqual(["resize 89x40"]);
});

test("a press anywhere in the app takes the focused pane's own size back", async () => {
  const { host, hostSize, box, frames } = await followingPane(false, true);
  await press(host);
  expect(hostSize.followingPty).toBe(false);
  expect([box.cols, box.rows]).toEqual([89, 40]);
  expect(frames).toEqual(["resize 89x40"]);
  await press(host);
  expect(frames).toEqual(["resize 89x40"]);
});

test("a press takes the size back for a pane that kept its own grid while another viewer sized the pty", async () => {
  const { host, sized, hostSize, box, frames } = await followingPane(false, true);
  hostSize.focus(sized, true);
  hostSize.ptySized(sized, box, { cols: 68, rows: 30 });
  hostSize.focus(sized, false);
  expect([box.cols, box.rows]).toEqual([89, 40]);
  frames.length = 0;
  await press(host);
  expect(frames).toEqual(["resize 89x40"]);
});

test("a press that opens another session takes nothing back for the one it leaves", async () => {
  const { host, hostSize, frames, isFocused } = await followingPane(false, true);
  await press(host, () => {
    isFocused.current = false;
  });
  expect(hostSize.followingPty).toBe(true);
  expect(frames).toEqual([]);
});

test("a pane that is not the focused one keeps the pty's grid when its window gains focus (#3594)", async () => {
  const { host, hostSize, box, frames } = await followingPane(false, false);
  host.dispatchEvent(new Event("focus"));
  await press(host);
  expect(hostSize.followingPty).toBe(true);
  expect([box.cols, box.rows]).toEqual([137, 40]);
  expect(frames).toEqual([]);
});

test("a phone only watching keeps watching when pressed or its window gains focus (#3406, D1)", async () => {
  const { host, hostSize, box, frames } = await followingPane(true, true);
  await press(host);
  host.dispatchEvent(new Event("focus"));
  expect(hostSize.followingPty).toBe(true);
  expect([box.cols, box.rows]).toEqual([137, 40]);
  expect(frames).toEqual([]);
});
