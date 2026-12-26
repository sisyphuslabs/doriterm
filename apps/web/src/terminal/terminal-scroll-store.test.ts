import { expect, test } from "bun:test";
import { createTerminalScrollStore } from "./terminal-scroll-store.ts";

const END = 800;

function fakeTerminal() {
  let top = END;
  const row = { getBoundingClientRect: () => ({ height: 20 }) };
  const element = {
    scrollTop: top,
    scrollHeight: 1000,
    clientHeight: 200,
    clientWidth: 1000,
    offsetLeft: 0,
    offsetWidth: 1000,
    parentElement: { clientWidth: 1000 },
    style: { getPropertyValue: () => "" },
    className: "",
    querySelector: () => row,
  } as unknown as HTMLElement & { scrollTop: number };
  const bridge = { getScrollbackCount: () => 40, usingAltScreen: () => false };
  const wt = { element, bridge, cols: 80, rows: 10 } as never;
  return { wt, element };
}

test("output marks unread even when it arrives before the reader's scroll snapshot (#4605)", () => {
  const pending: (() => void)[] = [];
  const schedule = (run: () => void) => {
    pending.push(run);
    return () => {
      const index = pending.indexOf(run);
      if (index >= 0) pending.splice(index, 1);
    };
  };
  const store = createTerminalScrollStore(schedule);
  const { wt, element } = fakeTerminal();
  const restore = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (() => ({
    paddingTop: "0px",
    paddingBottom: "0px",
    paddingLeft: "0px",
    paddingRight: "0px",
    borderLeftWidth: "0px",
    borderRightWidth: "0px",
  })) as unknown as typeof getComputedStyle;
  try {
    store.resized(wt);
    pending.shift()?.();
    expect(store.snapshot().unread).toBe(false);

    // The browser has moved the viewport, but its scroll event has not reached the store yet.
    element.scrollTop = 300;
    store.read(wt);
    store.wrote(wt);
    pending.shift()?.();

    expect(element.scrollTop).toBe(300);
    expect(store.snapshot().unread).toBe(true);
  } finally {
    globalThis.getComputedStyle = restore;
  }
});

test("output at the bottom stays followed and does not show the unread badge (#4605)", () => {
  const pending: (() => void)[] = [];
  const store = createTerminalScrollStore((run) => {
    pending.push(run);
    return () => {};
  });
  const { wt, element } = fakeTerminal();
  const restore = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (() => ({
    paddingTop: "0px",
    paddingBottom: "0px",
    paddingLeft: "0px",
    paddingRight: "0px",
    borderLeftWidth: "0px",
    borderRightWidth: "0px",
  })) as unknown as typeof getComputedStyle;
  try {
    store.resized(wt);
    pending.shift()?.();
    store.wrote(wt);
    pending.shift()?.();
    expect(element.scrollTop).toBe(END);
    expect(store.snapshot().unread).toBe(false);
  } finally {
    globalThis.getComputedStyle = restore;
  }
});
