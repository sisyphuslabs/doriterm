import { afterEach, beforeEach, expect, test } from "bun:test";
import { WTerm } from "@wterm/dom";
import { swapGlobals } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom keeps a view that follows output on its end unless the reader moves it: a scroll is
 * theirs only after their own input on the terminal (a wheel, a scroll key, a touch, a pointer held), or when the host
 * moves the view for them (scrollViewTo). A scroll the browser makes on its own while the view follows (a focus that
 * reveals the field at an old row, #3618, or a clamp) is undone; one the reader made leaves the view where they put it,
 * and a later scroll nobody made no longer brings it back. Driven on a WTerm built around stand-ins for the few DOM calls
 * its constructor and its scroll handling make, with animation frames the test runs itself; the scroll box clamps as a
 * browser's does.
 */

type Listener = (event: object) => void;

function target() {
  const listeners = new Map<string, Listener[]>();
  return {
    addEventListener: (type: string, listener: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener: (type: string, listener: Listener) => {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((each) => each !== listener),
      );
    },
    fire: (type: string, event: object = {}) => {
      for (const listener of listeners.get(type) ?? []) listener({ type, ...event });
    },
  };
}

function node() {
  return {
    ...target(),
    className: "",
    style: {},
    classList: { add() {}, remove() {}, toggle: () => false, contains: () => false },
    setAttribute() {},
    appendChild: <T>(child: T) => child,
    remove() {},
    contains: () => false,
  };
}

const CONTENT_HEIGHT = 1000;
const VIEW_HEIGHT = 200;
const END = CONTENT_HEIGHT - VIEW_HEIGHT;

let booked = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
const runFrames = (count: number): void => {
  for (let frame = 0; frame < count; frame++) {
    const due = [...booked.values()];
    booked = new Map();
    for (const run of due) run(0);
  }
};

let restore = (): void => {};
let made: WTerm[] = [];
beforeEach(() => {
  booked = new Map();
  restore = swapGlobals({
    document: { createElement: node },
    requestAnimationFrame: (run: FrameRequestCallback) => {
      booked.set(nextFrameId, run);
      return nextFrameId++;
    },
    cancelAnimationFrame: (id: number) => void booked.delete(id),
  });
});
afterEach(() => {
  for (const wt of made) wt.destroy();
  made = [];
  restore();
});

function following() {
  const document = { ...target(), visibilityState: "visible", defaultView: target(), createElement: node };
  let top = END;
  const element = {
    ...node(),
    ownerDocument: document,
    scrollHeight: CONTENT_HEIGHT,
    clientHeight: VIEW_HEIGHT,
    innerHTML: "",
    get scrollTop(): number {
      return top;
    },
    set scrollTop(value: number) {
      top = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
    },
  };
  const wt = new WTerm(element as unknown as HTMLElement);
  made.push(wt);
  const scroll = (to: number): void => {
    element.scrollTop = to;
    element.fire("scroll");
  };
  return { wt, element, document, scroll };
}

test("a scroll the reader did not make puts a following view back on its end (#3618)", () => {
  const { element, scroll } = following();
  scroll(300);
  expect(element.scrollTop).toBe(END);
});

test.each([
  ["a wheel", "wheel", {}],
  ["a scroll key", "keydown", { key: "PageUp" }],
  ["a touch", "touchstart", { touches: [{}] }],
  ["a pointer pressed", "pointerdown", { pointerId: 1 }],
] as const)("%s on the terminal makes the scroll after it the reader's: the view stops following", (_, type, event) => {
  const { element, document, scroll } = following();
  element.fire(type, event);
  scroll(300);
  expect(element.scrollTop).toBe(300);
  element.fire("touchend", { touches: [] });
  document.fire("pointerup", { pointerId: 1 });
  runFrames(10);
  // Frames after the reader's input: a scroll nobody made, which a following view would undo.
  scroll(280);
  expect(element.scrollTop).toBe(280);
});

test("a pointer held on the terminal keeps its scrolls the reader's however long the drag goes on", () => {
  const { element, scroll } = following();
  element.fire("pointerdown", { pointerId: 1 });
  runFrames(60);
  scroll(300);
  expect(element.scrollTop).toBe(300);
});

test.each([
  ["a pinch, a wheel with Ctrl,", "wheel", { ctrlKey: true }],
  ["a key that types", "keydown", { key: "a" }],
] as const)("%s scrolls nothing of the reader's: the view stays on its end", (_, type, event) => {
  const { element, scroll } = following();
  element.fire(type, event);
  scroll(300);
  expect(element.scrollTop).toBe(END);
});

test("the host's move for the reader (scrollViewTo) takes the view off the end with no input of theirs", () => {
  const { wt, element, scroll } = following();
  wt.scrollViewTo(300);
  element.fire("scroll");
  expect(element.scrollTop).toBe(300);
  scroll(280);
  expect(element.scrollTop).toBe(280);
});

test("the host's move for the reader to the end makes the view follow again", () => {
  const { wt, element, scroll } = following();
  wt.scrollViewTo(300);
  wt.scrollViewTo(END);
  scroll(300);
  expect(element.scrollTop).toBe(END);
});

test("a scroll while the terminal has no box (its tab hidden) is not the reader back at the end: they stay away", () => {
  const { element, scroll } = following();
  element.fire("wheel", {});
  scroll(300);
  expect(element.scrollTop).toBe(300);
  // The tab is hidden within the reader's frames: the element loses its box, the browser clamps scrollTop to 0 and
  // fires scroll. 0 - 0 - 0 reads as at the end, but nobody went there.
  element.scrollHeight = 0;
  element.clientHeight = 0;
  scroll(0);
  // Shown again: the box is back and the browser puts the reader's scroll back.
  element.scrollHeight = CONTENT_HEIGHT;
  element.clientHeight = VIEW_HEIGHT;
  scroll(300);
  runFrames(10);
  // A scroll nobody made, which a view that follows would undo: the reader is still away and stays where it lands.
  scroll(280);
  expect(element.scrollTop).toBe(280);
});

test("a pointer held while the terminal has no box does not make its scroll the reader back at the end", () => {
  const { element, scroll } = following();
  element.fire("pointerdown", { pointerId: 1 });
  scroll(300);
  element.scrollHeight = 0;
  element.clientHeight = 0;
  scroll(0);
  element.scrollHeight = CONTENT_HEIGHT;
  element.clientHeight = VIEW_HEIGHT;
  scroll(300);
  element.ownerDocument.fire("pointerup", { pointerId: 1 });
  runFrames(10);
  scroll(280);
  expect(element.scrollTop).toBe(280);
});
