import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { handedTurns } from "../browser/handed-turns.ts";
import type { MachineLayout } from "./use-layout-docs.ts";
import { useAttention } from "./use-attention.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const read = (machineId: string | null): MachineLayout => ({
  machine: machineId,
  machineId,
  doc: {},
  loaded: true,
  readOnly: null,
  edit: async () => true,
});
const view = { active: null, zoomed: null, seen: {}, remember: () => undefined };

function Screen({ layouts }: { readonly layouts: readonly MachineLayout[] }) {
  useAttention([], layouts, view, "t1");
  return null;
}

test("a layout that changes draws nobody again who asks which machines were read", async () => {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Screen layouts={[read(null)]} />));
  expect(handedTurns.value.read).toEqual(new Set([""]));
  let told = 0;
  const stop = handedTurns.subscribe(() => void (told += 1));

  await act(async () => root.render(<Screen layouts={[read(null)]} />));
  expect(told).toBe(0);
  await act(async () => root.render(<Screen layouts={[read(null), read("m1")]} />));
  expect([told, handedTurns.value.read]).toEqual([1, new Set(["", "m1"])]);

  stop();
  await act(async () => root.unmount());
  expect(handedTurns.value.read).toEqual(new Set());
});
