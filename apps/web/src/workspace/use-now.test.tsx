import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useNow } from "./use-now.ts";

// bun test has no DOM: React's client renderer reads `window` and a container, as in use-tab-opening.test.tsx.
const view = { HTMLIFrameElement: function NoFrame() {}, document: { activeElement: null } };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
} as unknown as Element;

const clock = { now: 1_000 };
const intervals = new Map<number, () => void>();
let root: Root;
const restore: (() => void)[] = [];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view, document: view.document });
  clock.now = 1_000;
  intervals.clear();
  let next = 0;
  const now = spyOn(Date, "now").mockImplementation(() => clock.now);
  const set = spyOn(globalThis, "setInterval").mockImplementation(((run: () => void) => {
    next += 1;
    intervals.set(next, run);
    return next;
  }) as unknown as typeof setInterval);
  const clear = spyOn(globalThis, "clearInterval").mockImplementation(((id: number) => {
    intervals.delete(id);
  }) as unknown as typeof clearInterval);
  restore.push(() => {
    now.mockRestore();
    set.mockRestore();
    clear.mockRestore();
  });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const undo of restore.splice(0)) undo();
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window", "document"]) Reflect.deleteProperty(globalThis, key);
});

const seen: number[] = [];

function Clock({ running }: { readonly running: boolean }): null {
  seen.push(useNow(1_000, running));
  return null;
}

test("a stopped clock runs no timer; started, it reads the time at once and then every second (R3 C5)", async () => {
  seen.length = 0;
  await act(async () => root.render(<Clock running={false} />));
  expect(intervals.size).toBe(0);

  clock.now = 61_000;
  await act(async () => root.render(<Clock running />));
  expect(seen.at(-1)).toBe(61_000);
  expect(intervals.size).toBe(1);

  clock.now = 62_000;
  await act(async () => {
    for (const run of intervals.values()) run();
  });
  expect(seen.at(-1)).toBe(62_000);

  await act(async () => root.render(<Clock running={false} />));
  expect(intervals.size).toBe(0);
});
