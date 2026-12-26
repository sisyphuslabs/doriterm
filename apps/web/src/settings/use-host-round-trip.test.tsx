import type { HcConnection } from "@doriface/client";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { measuredConnection, useHostRoundTrip } from "./use-host-round-trip.ts";

// bun test has no DOM: React's client renderer reads `window` and a container. These stand in for exactly what is
// read, and are taken away after each test.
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

let root: Root;
let page: EventTarget & { visibilityState: DocumentVisibilityState };
const saved = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  page = Object.assign(new EventTarget(), { visibilityState: "visible" } satisfies Pick<Document, "visibilityState">);
  const globals = { IS_REACT_ACT_ENVIRONMENT: true, window: view, document: page };
  for (const [key, value] of Object.entries(globals)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  root = createRoot(container);
});

afterEach(async () => {
  try {
    await act(async () => root.unmount());
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, key);
      else Object.defineProperty(globalThis, key, descriptor);
    }
    saved.clear();
  }
});

const connectionAnsweredBy = () => {
  const pending: (() => void)[] = [];
  const connection = {
    call: () => new Promise<void>((resolve) => void pending.push(resolve)),
  } as unknown as HcConnection;
  const answer = (): void => {
    for (const reply of pending.splice(0)) reply();
  };
  return { connection, answer, outstanding: () => pending.length };
};

const shown: (number | undefined)[] = [];
function Probe({ connection }: { readonly connection: HcConnection | null }) {
  shown.push(useHostRoundTrip(connection));
  return null;
}

test("a replaced connection shows no round trip until the new connection has answered", async () => {
  shown.length = 0;
  const first = connectionAnsweredBy();
  await act(async () => root.render(<Probe connection={first.connection} />));
  await act(async () => first.answer());
  expect(shown.at(-1)).toBeNumber();

  const second = connectionAnsweredBy();
  await act(async () => root.render(<Probe connection={second.connection} />));
  expect(shown.at(-1)).toBeUndefined();

  await act(async () => second.answer());
  expect(shown.at(-1)).toBeNumber();
});

test("a connection that pauses and comes back shows no round trip until it has answered again", async () => {
  shown.length = 0;
  const live = connectionAnsweredBy();
  await act(async () => root.render(<Probe connection={live.connection} />));
  await act(async () => live.answer());
  expect(shown.at(-1)).toBeNumber();

  await act(async () => root.render(<Probe connection={null} />));
  await act(async () => root.render(<Probe connection={live.connection} />));
  expect(shown.at(-1)).toBeUndefined();

  await act(async () => live.answer());
  expect(shown.at(-1)).toBeNumber();
});

test("a disconnected machine shows no round trip, not the last one measured", async () => {
  shown.length = 0;
  const live = connectionAnsweredBy();
  await act(async () => root.render(<Probe connection={live.connection} />));
  await act(async () => live.answer());
  expect(shown.at(-1)).toBeNumber();

  await act(async () => root.render(<Probe connection={null} />));
  expect(shown.at(-1)).toBeUndefined();
});

test("only a live session is measured: one being carried on over a new socket shows no round trip", () => {
  const { connection } = connectionAnsweredBy();
  expect(measuredConnection({ phase: "open", connection, path: "relay" })).toBe(connection);
  expect(measuredConnection({ phase: "open", connection, path: "relay", resuming: true })).toBeNull();
  expect(measuredConnection({ phase: "connecting", attempt: 1, stale: connection })).toBeNull();
});

test("an older probe that fails after a newer one answered does not clear the newer round trip", async () => {
  shown.length = 0;
  const replies: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const connection = {
    call: () => new Promise<void>((resolve, reject) => void replies.push({ resolve, reject })),
  } as unknown as HcConnection;
  await act(async () => root.render(<Probe connection={connection} />));
  page.visibilityState = "hidden";
  await act(async () => {
    page.dispatchEvent(new Event("visibilitychange"));
  });
  page.visibilityState = "visible";
  await act(async () => {
    page.dispatchEvent(new Event("visibilitychange"));
  });
  expect(replies).toHaveLength(2);

  await act(async () => replies[1]?.resolve());
  expect(shown.at(-1)).toBeNumber();
  await act(async () => replies[0]?.reject(new Error("lost")));
  expect(shown.at(-1)).toBeNumber();
});

test("a hidden page waits to measure until shown, even when the connection changes", async () => {
  page.visibilityState = "hidden";
  const first = connectionAnsweredBy();
  await act(async () => root.render(<Probe connection={first.connection} />));
  expect(first.outstanding()).toBe(0);
  page.visibilityState = "visible";
  await act(async () => {
    page.dispatchEvent(new Event("visibilitychange"));
  });
  expect(first.outstanding()).toBe(1);

  page.visibilityState = "hidden";
  await act(async () => {
    page.dispatchEvent(new Event("visibilitychange"));
  });
  const second = connectionAnsweredBy();
  await act(async () => root.render(<Probe connection={second.connection} />));
  await act(async () => first.answer());
  expect(second.outstanding()).toBe(0);
  expect(shown.at(-1)).toBeUndefined();

  page.visibilityState = "visible";
  await act(async () => {
    page.dispatchEvent(new Event("visibilitychange"));
  });
  expect(first.outstanding()).toBe(0);
  expect(second.outstanding()).toBe(1);
  await act(async () => second.answer());
  expect(shown.at(-1)).toBeNumber();
});
