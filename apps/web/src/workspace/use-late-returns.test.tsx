import type { JsonObject } from "@doriface/protocol";
import type { DocEdit } from "@doriface/protocol/layout";
import { readUiDoc } from "@doriface/protocol/panels";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useLateReturns } from "./use-late-returns.ts";

const PANE = "local/tb/p1";
/** Handed over by a page of the app that has started again since; no pane is drawn anywhere here. */
const handover = { id: "h1", by: "t7", reason: "Sign in", at: 1, app: "before the app started again" };
let doc: JsonObject;
let over: readonly string[];

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const calls = ["show", "hide", "close", "command", "onState", "handOver", "handedPage", "giveBack"];
  Reflect.set(globalThis, "doriface", {
    browser: {
      ...Object.fromEntries(calls.map((name) => [name, () => undefined])),
      turns: async () => [],
      wasGivenBack: async (id: string) => over.includes(id),
    },
  });
});
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "doriface");
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});
beforeEach(() => {
  doc = { holds: { [PANE]: { kind: "human", handover } } };
  over = ["h1"];
});

const takes = async (change: DocEdit): Promise<boolean> => {
  const next = change(doc);
  if (next !== null) doc = next;
  return next !== null;
};
const returned = (): unknown => readUiDoc(doc).raw["holds"];

type Layouts = Parameters<typeof useLateReturns>[0];
const arrive = async (...arrivals: readonly Layouts[]): Promise<void> => {
  function Screen({ layouts }: { readonly layouts: Layouts }) {
    useLateReturns(layouts);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  for (const layouts of arrivals)
    // oxlint-disable-next-line no-await-in-loop -- one after the other, as they come
    await act(async () => root.render(<Screen layouts={layouts} />));
  await act(async () => root.unmount());
};
const layout = (editUi: Layouts[number]["editUi"] = takes): Layouts[number] => ({ ui: readUiDoc(doc), editUi });

test("a page given back before its machine was here is told there once it comes, whoever handed it over", async () => {
  await arrive([], [layout()]);
  expect(returned()).toMatchObject({
    [PANE]: { kind: "agent", terminal: "t7", handover: { returned: expect.any(Number) } },
  });
});

test("a machine that could not be written to is told when its layout is read again", async () => {
  await arrive([layout(() => Promise.reject(new Error("the machine is away")))], [layout()]);
  expect(returned()).toMatchObject({ [PANE]: { handover: { returned: expect.any(Number) } } });
});

test("a page the person still has, here or in another app, is left alone", async () => {
  over = [];
  const before = doc;
  await arrive([layout()]);
  expect(doc).toBe(before);
});
