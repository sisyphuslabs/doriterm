import { afterEach, beforeEach, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type PaletteMode, showPalette, togglePalette, usePaletteMode } from "./palette-store.ts";

function NoFrame() {}

// The suite has no DOM: React's client renderer reads `window` and a container, as in use-layout-claim.test.tsx.
const view = { HTMLIFrameElement: NoFrame, document: { activeElement: null } };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
} as unknown as Element;

let root: Root;
let mode: PaletteMode | null;

function Reader() {
  mode = usePaletteMode();
  return null;
}

const mount = () => act(async () => root.render(createElement(Reader)));
const unmount = () => act(async () => root.render(null));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view });
  root = createRoot(container);
  await mount();
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window"]) Reflect.deleteProperty(globalThis, key);
});

test("the palette's key opens it on everything and closes it from any mode", async () => {
  await act(async () => togglePalette());
  expect(mode).toBe("all");
  await act(async () => showPalette("files"));
  expect(mode).toBe("files");
  await act(async () => togglePalette());
  expect(mode).toBeNull();
});

test("a palette left open is closed when its workspace comes back", async () => {
  await act(async () => showPalette("all"));
  expect(mode).toBe("all");
  await unmount();
  await mount();
  expect(mode).toBeNull();
});
