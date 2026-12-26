import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useSheetDrag } from "./sheet-drag.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

let root: Root;
let sheet: HTMLDivElement;
let row: HTMLDivElement;
let doneButton: HTMLButtonElement;
let doneClicks: number;
let captures: number[];
const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

function Probe() {
  const popup = useRef<HTMLDivElement>(null);
  return createElement(
    "div",
    { ref: popup },
    createElement(
      "div",
      { onPointerDown: useSheetDrag(popup) },
      createElement(
        "button",
        {
          "data-sheet-done": true,
          onClick: () => {
            doneClicks++;
          },
        },
        "Done",
      ),
    ),
  );
}

// Keep the real DOM subscriptions. Count live listener identities so an unmatched removal cannot hide a leak.
function trackListeners(target: HTMLElement): void {
  listeners.clear();
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  target.addEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    const current = listeners.get(type) ?? new Set<EventListenerOrEventListenerObject>();
    current.add(listener);
    listeners.set(type, current);
    add(type, listener, options);
  };
  target.removeEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ) => {
    listeners.get(type)?.delete(listener);
    remove(type, listener, options);
  };
}

const count = (type: string): number => listeners.get(type)?.size ?? 0;

function fire(type: string, id: number, y: number, t: number, target: HTMLElement = row, button = 0): void {
  const event = new PointerEvent(type, { bubbles: true, pointerId: id, clientY: y, button });
  Object.defineProperty(event, "timeStamp", { value: t });
  target.dispatchEvent(event);
}
const down = (id: number, y: number, t: number): void => fire("pointerdown", id, y, t);

describe("useSheetDrag interrupted multi-pointer drags (#3032)", () => {
  beforeEach(async () => {
    doneClicks = 0;
    captures = [];
    const container = document.createElement("div");
    root = createRoot(container);
    await act(async () => root.render(createElement(Probe)));
    const popup = container.querySelector("div");
    const title = popup?.querySelector("div");
    const done = title?.querySelector("button");
    if (!popup || !title || !done) throw new Error("Missing sheet, title or Done button");
    sheet = popup;
    row = title;
    doneButton = done;
    // The test DOM has no layout or pointer capture.
    Object.defineProperty(sheet, "offsetHeight", { value: 500 });
    row.setPointerCapture = (id) => {
      captures.push(id);
    };
    trackListeners(row);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  test("a second pointer's press and lift mid-drag neither settles the sheet nor ends the first drag", () => {
    down(1, 100, 0);
    fire("pointermove", 1, 300, 50);
    expect(sheet.style.transform).toBe("translateY(200px)");

    down(2, 150, 60); // a second pointer presses the title row mid-drag
    fire("pointerup", 2, 150, 70); // ...and lifts: the first drag must be untouched

    expect(sheet.style.transform).toBe("translateY(200px)"); // not settled back, not dismissed
    fire("pointermove", 1, 400, 200); // the first pointer still drags after a dwell
    expect(sheet.style.transform).toBe("translateY(300px)");
    fire("pointerup", 1, 400, 210); // dragged 300 of 500, slowly: dismissed by distance
    expect(doneClicks).toBe(1);
    expect(count("pointermove")).toBe(0);
    expect(count("pointerup")).toBe(0);
    expect(count("pointercancel")).toBe(0);
  });

  test("repeated second-pointer interruptions accumulate no listeners and the first drag still completes", () => {
    down(1, 100, 0);
    for (let i = 0; i < 5; i += 1) {
      down(10 + i, 100, 100 + i);
      fire("pointerup", 10 + i, 100, 110 + i);
    }
    expect(captures).toEqual([1]);
    expect(count("pointermove")).toBe(1);
    expect(count("pointerup")).toBe(1);
    expect(count("pointercancel")).toBe(1);

    fire("pointermove", 1, 200, 500);
    expect(sheet.style.transform).toBe("translateY(100px)");
    fire("pointerup", 1, 200, 600); // dragged 100 of 500: settles back
    expect(doneClicks).toBe(0);
    expect(sheet.style.transform).toBe("");
    expect(count("pointermove")).toBe(0);
    expect(count("pointerup")).toBe(0);
    expect(count("pointercancel")).toBe(0);
  });

  test("a full single-pointer drag past a third of the sheet dismisses through its own Done", () => {
    down(1, 100, 0);
    fire("pointermove", 1, 400, 300); // a slow drag: the velocity window sees no motion
    expect(sheet.style.transform).toBe("translateY(300px)");
    fire("pointerup", 1, 400, 310);
    expect(doneClicks).toBe(1);
    expect(sheet.style.transition).toBe("");
  });

  test("a pointercancel settles the sheet back without dismissing, and a later drag works", () => {
    down(1, 100, 0);
    fire("pointermove", 1, 400, 100);
    fire("pointercancel", 1, 400, 150);
    expect(doneClicks).toBe(0);
    expect(sheet.style.transform).toBe("");
    expect(count("pointermove")).toBe(0);
    expect(count("pointerup")).toBe(0);
    expect(count("pointercancel")).toBe(0);

    down(9, 100, 300); // a fresh drag after the cancel
    fire("pointermove", 9, 200, 600); // slow: the velocity window sees no motion
    expect(sheet.style.transform).toBe("translateY(100px)");
    fire("pointerup", 9, 200, 610);
    expect(doneClicks).toBe(0);
    expect(sheet.style.transform).toBe("");
  });

  test("a press on the Done button or with a non-left button starts no drag", () => {
    fire("pointerdown", 1, 100, 0, doneButton);
    fire("pointerdown", 1, 100, 0, row, 2);
    expect(captures).toEqual([]);
    expect(count("pointermove")).toBe(0);
    expect(count("pointerup")).toBe(0);
    expect(count("pointercancel")).toBe(0);
  });
});
