import { afterEach, beforeEach, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { MachineView } from "@doriface/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FakeCore, space } from "../roster/fake-core.test-support.ts";
import { type MachineLayout, useLayoutDocs } from "./use-layout-docs.ts";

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

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window"]) Reflect.deleteProperty(globalThis, key);
});

const NO_MACHINES: readonly MachineView[] = [];
const layout = { spaces: [space("spc")] };

async function open(id: string) {
  const core = new FakeCore(id);
  core.setDoc("herdr-app", layout);
  const connection = core.connection() as unknown as HcConnection;
  let got: readonly MachineLayout[] = [];
  function Reader() {
    got = useLayoutDocs(connection, NO_MACHINES).layouts;
    return null;
  }
  const render = () => act(async () => root.render(createElement(Reader)));
  await render();
  return { core, render, layouts: () => got };
}

test("a render with nothing read since gives the same layouts", async () => {
  const { render, layouts } = await open("layouts-steady");
  const before = layouts();
  expect(before[0]).toMatchObject({ loaded: true, readOnly: null });
  await render();
  expect(layouts()).toBe(before);
});

test("another device's write gives new layouts", async () => {
  const { core, layouts } = await open("layouts-change");
  const before = layouts();
  await act(async () => core.setDoc("herdr-app", { spaces: [space("spc"), space("new")] }));
  expect(layouts()).not.toBe(before);
  expect(layouts()[0]?.doc).toEqual({ spaces: [space("spc"), space("new")] });
});
