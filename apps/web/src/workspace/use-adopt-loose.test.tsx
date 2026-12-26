import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { terminal } from "../roster/fake-core.test-support.ts";
import { ADOPT_GRACE_MS } from "./adoption.ts";
import { useAdoptLoose } from "./use-adopt-loose.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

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
  jest.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window"]) Reflect.deleteProperty(globalThis, key);
});

const connection = {} as HcConnection;
const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

/** The page with no terminal yet, whose layouts stay the same array until something is read (use-layout-docs.ts). */
async function open(answers: (() => Promise<boolean>)[]) {
  let writes = 0;
  const failures: string[] = [];
  const failed = (message: string) => void failures.push(message);
  const edit = () => {
    writes += 1;
    return answers.shift()?.() ?? Promise.resolve(true);
  };
  const layouts: readonly MachineLayout[] = [
    { machine: null, machineId: null, doc: { spaces: [] }, loaded: true, readOnly: null, edit },
  ];
  function Page({ terminals }: { readonly terminals: readonly Terminal[] }) {
    useAdoptLoose(connection, layouts, terminals, failed);
    return null;
  }
  const show = (terminals: readonly Terminal[]) => act(async () => root.render(createElement(Page, { terminals })));
  await show([]);
  return { show, writes: () => writes, failures };
}

test("a terminal started outside the app is adopted a grace later, with nothing else happening", async () => {
  const { show, writes } = await open([]);
  await show([terminal("t1")]);
  await wait(ADOPT_GRACE_MS - 1);
  expect(writes()).toBe(0);
  await wait(1);
  expect(writes()).toBe(1);
});

test("an adoption the host refused is tried again, with nothing else happening", async () => {
  const { show, writes, failures } = await open([() => Promise.reject(new Error("busy"))]);
  await show([terminal("t1")]);
  await wait(ADOPT_GRACE_MS);
  expect(writes()).toBe(1);
  expect(failures).toEqual(["busy"]);
  await wait(ADOPT_GRACE_MS);
  expect(writes()).toBe(2);
});
