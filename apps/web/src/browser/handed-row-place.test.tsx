import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { readUiDoc } from "@doriface/protocol/panels";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HandedTurn } from "./browser-bridge.ts";
import HandedRowPlace from "./handed-row-place.tsx";
import { handedTurns, isEnded, isGone, NOTHING_HANDED, pageOpened, stripInView, tellReturned } from "./handed-turns.ts";
import type { EditHold } from "./page-handover.tsx";

const first: HandedTurn = {
  pane: "tb/p1",
  id: "h1",
  by: "t7",
  reason: "Sign in",
  since: 1,
  site: "https://github.com",
};
const second: HandedTurn = { pane: "tb/p2", id: "h2", by: "t8", reason: "Press Pay", since: 2, site: null };
/** The desktop app, as the page sees it: it alone keeps the turns. */
let turns: readonly HandedTurn[] = [];
let host: HTMLElement;
let root: Root;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const calls = Object.fromEntries(
    ["show", "hide", "close", "command", "onState"].map((name) => [name, () => undefined]),
  );
  Reflect.set(globalThis, "doriface", {
    browser: {
      ...calls,
      turns: async () => turns,
      giveBack: async (pane: string) => (turns = turns.filter((turn) => turn.pane !== pane)),
    },
  });
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  jest.useFakeTimers();
  handedTurns.set({ ...NOTHING_HANDED, read: new Set([""]) });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.useRealTimers();
});

/** The app starts with `kept`, and the moment a strip gets to come into view is over. */
const start = async (...kept: readonly HandedTurn[]): Promise<void> => {
  turns = kept;
  await act(async () => root.render(<HandedRowPlace />));
  await act(async () => void jest.advanceTimersByTime(1_000));
};
const row = (): string => host.querySelector('[data-slot="handed-row"]')?.textContent ?? "";
const press = (): Promise<void> => act(async () => host.querySelector<HTMLElement>('[data-part="give"]')?.click());

test("a page whose pane is gone is asked back above the window, one press for each", async () => {
  await start(first, second);
  expect(row()).toContain("The page is closed.");
  expect(row()).toContain("1 more after this");
  await press();
  expect(turns).toEqual([second]);
});

test("it stays away while the page's own strip is in view, and names the request once that is not", async () => {
  pageOpened(first.pane, async () => undefined);
  stripInView(first.pane, true);
  await start(first);
  expect(row()).toBe("");
  await act(async () => stripInView(first.pane, false));
  await act(async () => void jest.advanceTimersByTime(1_000));
  expect(row()).toContain("Agent “t7” asks: “Sign in”");
});

test("a pane whose machine's layout was not read yet is not said to be closed, and its agent is still to be told", async () => {
  handedTurns.set(NOTHING_HANDED);
  await start(first);
  expect(row()).toContain("Agent “t7” asks: “Sign in”");
  await press();
  expect(turns).toEqual([]);
  expect(isEnded(first.pane, first.id)).toBe(false);
});

test.each([
  ["was refused", (edit: Parameters<EditHold>[0]) => (edit(readUiDoc(null), ""), Promise.reject(new Error("refused")))],
  ["reached nothing", async () => false],
])("an agent counts as told only once the write landed, not when it %s", async (how, editHold: EditHold) => {
  const id = `h-${how}`;
  await expect(tellReturned(editHold, "tb/p9", id)).rejects.toThrow();
  expect(isEnded("tb/p9", id)).toBe(false);
  await tellReturned(async (edit) => void edit(readUiDoc(null), ""), "tb/p9", id);
  expect(isEnded("tb/p9", id)).toBe(true);
});

test("a missing pane is gone only from the machine whose layout was read", () => {
  const read = { ...NOTHING_HANDED, read: new Set(["m1"]) };
  expect(["m1/tb/p1", "m2/tb/p1", "tb/p1"].map((pane) => isGone(read, pane))).toEqual([true, false, false]);
});

test.each([
  ["is refused", () => Promise.reject(new Error("the write was refused"))],
  ["finds no document, as the machine is away", async () => false],
])("a return that %s leaves the page with the person", async (_name, editHold) => {
  pageOpened(first.pane, editHold);
  await start(first);
  await press();
  expect(turns).toEqual([first]);
  expect(row()).toContain("That did not work.");
});
