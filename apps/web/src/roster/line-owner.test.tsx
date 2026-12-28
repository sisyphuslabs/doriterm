import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { ToastProvider, useToastManager } from "@doriface/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type Lines, LOOKS_OFF_MS, OWN_LINE, useLineOwner } from "./line-wait.ts";

const WHY = "Not connected";
let root: Root;
let lines: Lines | undefined;
let notices: readonly unknown[] = [];
let draws = 0;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});
beforeEach(() => {
  jest.useFakeTimers();
  draws = 0;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  document.body.replaceChildren();
});

function Page({ why }: { readonly why: string | null }): null {
  draws += 1;
  // One that is closing stays in the list until its fade ends.
  notices = useToastManager()
    .toasts.filter((toast) => toast.transitionStatus !== "ending")
    .map((toast) => toast.title);
  lines = useLineOwner(new Map([[OWN_LINE, why]]));
  return null;
}
const draw = (why: string | null): Promise<void> =>
  act(async () =>
    root.render(
      <ToastProvider>
        <Page why={why} />
      </ToastProvider>,
    ),
  );
const pass = (ms: number): Promise<void> => act(async () => void jest.advanceTimersByTime(ms));

test("a dropped line holds at once, looks off when its moment is over, and then draws nothing more", async () => {
  await draw(null);
  expect(lines?.of(null)).toBeNull();
  await draw(WHY);
  expect(lines?.of(null)).toEqual({ why: WHY, looksOff: false });
  await pass(LOOKS_OFF_MS - 1);
  expect(lines?.of(null)?.looksOff).toBe(false);
  await pass(1);
  expect(lines?.of(null)?.looksOff).toBe(true);
  const settled = draws;
  await pass(60_000);
  expect(draws).toBe(settled);
  await draw(null);
  expect(lines?.of(null)).toBeNull();
});

test("a press on a dropped line is refused with one notice, however often it is pressed, gone with the line's return", async () => {
  await draw(null);
  expect(lines?.refused(null)).toBe(false);
  await draw(WHY);
  await act(async () => {
    expect(lines?.refused(null)).toBe(true);
    expect(lines?.refused("build-box")).toBe(true);
  });
  expect(notices).toEqual([WHY]);
  await draw(null);
  await pass(1_000);
  expect(notices).toEqual([]);
});
