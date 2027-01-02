import { afterEach, beforeEach, expect, test } from "bun:test";
import type { HcConnection, TerminalStream } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import type { WTerm } from "@wterm/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { rosterFor } from "../roster/rosters.ts";
import type { HostSize } from "./host-size.ts";
import type { OutputPacer } from "./output-pacer.ts";
import { usePtySize } from "./use-pty-size.ts";

// bun test has no DOM: React's client renderer reads `window` and a container, which stand in for exactly that.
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

const connection = {
  closed: false,
  hello: { core: { id: "use-pty-size" }, version: "0.1.23" },
  features: new Set(),
  // Never answered: the test says itself what the roster holds.
  call: () => new Promise(() => undefined),
  subscribe: () => new Promise(() => undefined),
  onEvent: () => () => undefined,
  onClose: () => () => undefined,
} as unknown as HcConnection;
const { live } = rosterFor(connection);
const stands = (cols: number, rows: number): void =>
  live.publish(live.state, new Map([["t1", { cols, rows } as Terminal]]));

let root: Root;
let told: string[];
const wt = {} as WTerm;
const stream = { current: {} as TerminalStream };
const pacer = { inOrder: (then: () => void) => then() } as OutputPacer;
const hostSize = {
  ptySized: (_stream: unknown, _view: unknown, size: { cols: number; rows: number }, _leads: unknown, news: boolean) =>
    told.push(`${size.cols}x${size.rows} ${news ? "news" : "read"}`),
} as unknown as HostSize;

function View() {
  usePtySize(connection, "t1", wt, stream, hostSize, pacer);
  return null;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view });
  root = createRoot(container);
  told = [];
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const name of ["IS_REACT_ACT_ENVIRONMENT", "window"]) Reflect.deleteProperty(globalThis, name);
});

test("the size a view finds as it starts is not news, each change after it is (#5562)", async () => {
  stands(200, 120);
  await act(async () => root.render(<View />));
  stands(113, 35);
  stands(113, 35);
  stands(49, 27);
  expect(told).toEqual(["200x120 read", "113x35 news", "49x27 news"]);
});
