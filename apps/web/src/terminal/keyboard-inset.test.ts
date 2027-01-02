import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import {
  KEYBOARD_REQUEST_MS,
  keyboardHeight,
  keyboardInset,
  LAYOUT_KEYBOARD_MIN,
  LayoutKeyboard,
  useSoftKeyboard,
} from "./keyboard-inset.ts";

test.each([
  ["no keyboard", { height: 844, offsetTop: 0, pageTop: 0, scale: 1 }, 0],
  ["a keyboard over the bottom", { height: 508, offsetTop: 0, pageTop: 0, scale: 1 }, 336],
  ["a keyboard with the page scrolled up under it", { height: 508, offsetTop: 120, pageTop: 120, scale: 1 }, 216],
  // An installed iOS app scrolls the document itself to show the focused field: the visual viewport has not moved in
  // the layout viewport (offsetTop 0), the layout viewport has moved down the page, and the keys, placed in the page,
  // move up with it. Measured from the layout viewport they stood a scroll's height over the keyboard.
  ["a keyboard with the document scrolled under it", { height: 508, offsetTop: 0, pageTop: 49, scale: 1 }, 287],
  ["a fractional viewport", { height: 507.6, offsetTop: 0, pageTop: 0, scale: 1 }, 336],
  ["a pinch zoom, which is not a keyboard", { height: 422, offsetTop: 0, pageTop: 0, scale: 2 }, 0],
] as const)("the keyboard inset under %s", (_, viewport, inset) => {
  expect(keyboardInset(844, viewport)).toBe(inset);
});

describe("a browser that resizes the page for the keyboard (#244)", () => {
  test("a shrink right after a tap in the terminal is the keyboard; growing back closes it", () => {
    const keyboard = new LayoutKeyboard();
    expect(keyboard.measure(390, 844, 0)).toBe(false);
    keyboard.ask(1000);
    expect(keyboard.measure(390, 508, 1200)).toBe(true);
    expect(keyboard.measure(390, 844, 5000)).toBe(false);
  });

  test("split screen shrinks the page with nobody asking: no keyboard, and it becomes the tallest", () => {
    const keyboard = new LayoutKeyboard();
    keyboard.measure(390, 844, 0);
    keyboard.ask(0);
    expect(keyboard.measure(390, 420, KEYBOARD_REQUEST_MS + 1)).toBe(false);
    // A keyboard in the half screen is measured from the half screen.
    keyboard.ask(10_000);
    expect(keyboard.measure(390, 250, 10_100)).toBe(true);
    expect(keyboard.measure(390, 420, 12_000)).toBe(false);
    // Leaving split screen is no keyboard either way.
    expect(keyboard.measure(390, 844, 13_000)).toBe(false);
  });

  test("a rotation with the keyboard up keeps it up, until the page grows back by a keyboard", () => {
    const keyboard = new LayoutKeyboard();
    keyboard.measure(390, 844, 0);
    keyboard.ask(100);
    expect(keyboard.measure(390, 508, 200)).toBe(true);
    expect(keyboard.measure(844, 190, 5000)).toBe(true);
    expect(keyboard.measure(844, 180, 5100)).toBe(true);
    expect(keyboard.measure(844, 390, 6000)).toBe(false);
    // Back to portrait, keyboard up again: the tallest portrait page is remembered.
    keyboard.ask(7000);
    expect(keyboard.measure(844, 190, 7100)).toBe(true);
    expect(keyboard.measure(390, 508, 8000)).toBe(true);
    expect(keyboard.measure(390, 844, 9000)).toBe(false);
  });
});

test("a pan by the keyboard's height zeroes the inset but not the keyboard's height", () => {
  const panned = { height: 508, offsetTop: 336, pageTop: 336, scale: 1 };
  expect(keyboardInset(844, panned)).toBe(0);
  expect(keyboardHeight(844, panned)).toBe(336);
  expect(keyboardHeight(844, { height: 844, offsetTop: 0, pageTop: 0, scale: 1 })).toBe(0);
});

test("a pinch zoom is no keyboard's height either", () => {
  expect(keyboardHeight(844, { height: 422, offsetTop: 0, pageTop: 0, scale: 2 })).toBe(0);
  expect(keyboardHeight(844, { height: 0, offsetTop: 0, pageTop: 0, scale: 0 })).toBe(0);
});

async function mountKeyboard(layoutHeight: number) {
  const viewport = Object.assign(new EventTarget(), {
    height: layoutHeight,
    offsetTop: 0,
    pageTop: 0,
    scale: 1,
  });
  const realViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const realClientHeight = Object.getOwnPropertyDescriptor(document.documentElement, "clientHeight");
  Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  Object.defineProperty(document.documentElement, "clientHeight", {
    configurable: true,
    get: () => layoutHeight,
  });

  const scope = document.createElement("div");
  const textarea = document.createElement("textarea");
  scope.append(textarea);
  document.body.append(scope);
  textarea.focus();

  let latest = { up: false, inset: 0, cramped: false };
  function Harness() {
    latest = useSoftKeyboard(scope);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));

  return {
    viewport,
    textarea,
    state: () => latest,
    resize: async (next: { height?: number; scale?: number }) => {
      if (next.height !== undefined) viewport.height = next.height;
      if (next.scale !== undefined) viewport.scale = next.scale;
      await act(async () => {
        viewport.dispatchEvent(new Event("resize"));
      });
    },
    cleanup: async () => {
      await act(async () => root.unmount());
      scope.remove();
      if (realViewport !== undefined) Object.defineProperty(window, "visualViewport", realViewport);
      else Reflect.deleteProperty(window, "visualViewport");
      if (realClientHeight !== undefined) {
        Object.defineProperty(document.documentElement, "clientHeight", realClientHeight);
      } else Reflect.deleteProperty(document.documentElement, "clientHeight");
    },
  };
}

describe("useSoftKeyboard blur protection", () => {
  beforeAll(() => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterAll(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });

  test("sub-threshold viewport jitter (1 px or toolbar below LAYOUT_KEYBOARD_MIN) never blurs the terminal", async () => {
    const rig = await mountKeyboard(800);
    try {
      await rig.resize({ height: 799 });
      expect(rig.state().up).toBe(false);
      expect(document.activeElement).toBe(rig.textarea);

      await rig.resize({ height: 800 - (LAYOUT_KEYBOARD_MIN - 1) });
      expect(rig.state().up).toBe(false);
      expect(document.activeElement).toBe(rig.textarea);

      await rig.resize({ height: 800 });
      expect(rig.state().up).toBe(false);
      expect(document.activeElement).toBe(rig.textarea);
    } finally {
      await rig.cleanup();
    }
  });

  test("pinch-zooming while the soft keyboard is up preserves open state and never blurs the terminal", async () => {
    const rig = await mountKeyboard(844);
    try {
      // Soft keyboard opens (336 px >= LAYOUT_KEYBOARD_MIN).
      await rig.resize({ height: 508, scale: 1 });
      expect(rig.state().up).toBe(true);
      expect(document.activeElement).toBe(rig.textarea);

      // User pinch-zooms: the viewport halves as its scale doubles, and the keyboard is as tall as before.
      await rig.resize({ height: 254, scale: 2 });
      expect(rig.state().up).toBe(true);
      expect(document.activeElement).toBe(rig.textarea);

      // User pinches back out while keyboard is still open: focus stays.
      await rig.resize({ height: 508, scale: 1 });
      expect(rig.state().up).toBe(true);
      expect(document.activeElement).toBe(rig.textarea);

      // The same zoomed in: the keyboard put away is gone, and the terminal blurs.
      await rig.resize({ height: 254, scale: 2 });
      await rig.resize({ height: 422, scale: 2 });
      expect(rig.state().up).toBe(false);
      expect(document.activeElement).not.toBe(rig.textarea);
      rig.textarea.focus();
      await rig.resize({ height: 508, scale: 1 });
      expect(rig.state().up).toBe(true);

      // User dismisses the soft keyboard at scale 1: now the terminal blurs cleanly.
      await rig.resize({ height: 844, scale: 1 });
      expect(rig.state().up).toBe(false);
      expect(document.activeElement).not.toBe(rig.textarea);
    } finally {
      await rig.cleanup();
    }
  });
});
