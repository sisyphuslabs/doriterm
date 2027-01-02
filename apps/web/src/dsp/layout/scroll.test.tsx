import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import type { DspNode } from "../document.ts";
import { SurfaceProvider } from "../interaction.tsx";
import { Scroll } from "./scroll.tsx";

const registered = !GlobalRegistrator.isRegistered;
if (registered) GlobalRegistrator.register();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// happy-dom lays nothing out: rows of 30 in a view of 100, and a size observer that the test sets off itself.
const ROW = 30;
const VIEW = 100;
let resized: (() => void)[] = [];
const kept = { ResizeObserver: globalThis.ResizeObserver };
class Observer {
  constructor(tell: () => void) {
    resized.push(tell);
  }
  observe(): void {}
  disconnect(): void {}
}
const sizes = { scrollHeight: (view: Element) => view.children.length * ROW, clientHeight: () => VIEW };
for (const [name, read] of Object.entries(sizes))
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get(this: Element) {
      return read(this);
    },
  });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { ResizeObserver: Observer });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  resized = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(globalThis, kept);
});
afterAll(async () => {
  for (const name of Object.keys(sizes)) Reflect.deleteProperty(HTMLElement.prototype, name);
  if (registered) await GlobalRegistrator.unregister();
});

function show(rows: number): HTMLElement {
  const c = Array.from({ length: rows }, (_, n): DspNode => ({ id: `r${n}`, k: "text", p: {}, c: [] }));
  const node: DspNode = { id: "log", k: "scroll", p: { stick: "end" }, c };
  act(() =>
    root.render(
      <SurfaceProvider root={node} blobs={new Map()} send={() => undefined}>
        <Scroll node={node}>
          {c.map(({ id }) => (
            <p key={id}>{id}</p>
          ))}
        </Scroll>
      </SurfaceProvider>,
    ),
  );
  const view = host.querySelector<HTMLElement>(".sf-scroll-view");
  if (view === null) throw new Error("no view");
  return view;
}
const END = (rows: number): number => rows * ROW - VIEW;

test("a list that follows its end goes there with each row", () => {
  expect(show(10).scrollTop).toBe(END(10));
  const view = show(11);
  view.dispatchEvent(new Event("scroll"));
  expect(view.scrollTop).toBe(END(11));
});

test("a scroll away from the end stays when a size is reported before the next render", async () => {
  const view = show(10);
  act(() => void view.dispatchEvent(new Event("scroll")));
  await act(async () => {
    view.scrollTop = 0;
    view.dispatchEvent(new Event("scroll"));
    for (const tell of resized) tell();
  });
  expect(view.scrollTop).toBe(0);
});

test("a scroll away from the end stays when a row had just moved the list, and one event tells of both", () => {
  show(10);
  const view = show(11);
  view.scrollTop = 0;
  act(() => void view.dispatchEvent(new Event("scroll")));
  expect(view.scrollTop).toBe(0);
});
