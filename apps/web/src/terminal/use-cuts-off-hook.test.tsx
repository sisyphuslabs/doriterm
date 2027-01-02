import { afterEach, beforeEach, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { JsonValue, MachineView } from "@doriface/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useCutsOff } from "./use-cuts-off.ts";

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

const HOST = `${"a".repeat(25)}q`;
const line = (name: string, kind: string, rest: string): MachineView => ({
  host: name,
  id: `${name}-id`,
  name,
  state: "connected",
  target: `exec '/bin/host' connect --${kind} --state-dir '/state' ${rest}`,
  via: true,
  version: "0.1.23",
});
/** The machine is called otherwise here than on the computer it was added on. */
const VIEWS = [line("build", "mesh", HOST), line("box-2", "attached", `${HOST} box`)];

let root: Root;
let shown: boolean[];
let asked: unknown[];
let answer: () => Promise<{ readonly value: JsonValue; readonly version: number }>;
const connection = {
  call: (method: string, params: unknown) => (asked.push([method, params]), answer()),
} as unknown as HcConnection;

function Words({ views = VIEWS, held = false }: { readonly views?: readonly MachineView[]; readonly held?: boolean }) {
  shown.push(useCutsOff(connection, "box-2/t1", views, held));
  return null;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view });
  root = createRoot(container);
  [shown, asked] = [[], []];
  answer = async () => ({ value: { v: 1, self: HOST, machines: [{ name: "box", cutsOff: true }] }, version: 1 });
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window"]) Reflect.deleteProperty(globalThis, key);
});

test("the computer the machine was added on is asked as the terminal opens, and what it said stays when it is away", async () => {
  await act(async () => root.render(<Words />));
  expect(asked).toEqual([["doc.get", { name: "doriface-attached", on: "build" }]]);
  expect(shown.at(-1)).toBe(true);
  answer = () => Promise.reject(new Error("unreachable"));
  await act(async () => root.render(<Words held />));
  expect(asked).toHaveLength(2);
  expect(shown.at(-1)).toBe(true);
});

test("a machine added on the first computer asks nobody, and nothing is claimed of it", async () => {
  await act(async () =>
    root.render(<Words views={[{ ...line("box-2", "mesh", HOST), target: "me@box", via: false }]} />),
  );
  expect(asked).toEqual([]);
  expect(shown.at(-1)).toBe(false);
});
