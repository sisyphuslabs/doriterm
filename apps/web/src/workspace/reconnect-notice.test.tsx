import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type ConnectionState, connectionStore } from "../connection/store.ts";
import { useConnectionNotice } from "./reconnect-status.tsx";

const DELAY_MS = 10_000;
const UP = { phase: "open" };
const DOWN = { phase: "open", resuming: true };
let root: Root;
let label: string | undefined;
let draws = 0;
let state: object = UP;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(connectionStore, "state", { configurable: true, get: () => state as ConnectionState });
});
afterAll(async () => {
  Reflect.deleteProperty(connectionStore, "state");
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});
beforeEach(() => {
  jest.useFakeTimers();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await link(UP);
  await act(async () => root.unmount());
  jest.useRealTimers();
  document.body.replaceChildren();
});

function Bar(): null {
  draws += 1;
  label = useConnectionNotice()?.label;
  return null;
}
const link = (next: object): Promise<void> => {
  state = next;
  return act(async () => root.render(<Bar />));
};
const pass = async (ms: number): Promise<void> => {
  await act(async () => void jest.advanceTimersByTime(ms));
  // What is due by then is put on screen in the next turn.
  await act(async () => void jest.advanceTimersByTime(0));
};

test("an outage is said once it has lasted its time, and then draws nothing more", async () => {
  await link(UP);
  await link(DOWN);
  await pass(DELAY_MS - 1);
  expect(label).toBeUndefined();
  await pass(1);
  expect(label).toBe("Reconnecting…");
  const settled = draws;
  await pass(60_000);
  expect(draws).toBe(settled);
});

test("an outage is said although its timer fires a millisecond early, as Firefox's do", async () => {
  await link(UP);
  await link(DOWN);
  jest.setSystemTime(Date.now() - 1);
  await pass(DELAY_MS);
  await pass(1);
  expect(label).toBe("Reconnecting…");
});

test("a link that is back within that time says nothing, and the next outage has its whole time again", async () => {
  await link(UP);
  await link(DOWN);
  await pass(DELAY_MS - 1);
  await link(UP);
  await pass(DELAY_MS);
  expect(label).toBeUndefined();
  await link(DOWN);
  await pass(DELAY_MS - 1);
  expect(label).toBeUndefined();
  await pass(1);
  expect(label).toBe("Reconnecting…");
});
