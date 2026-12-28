import { describe, expect, test } from "bun:test";
import type { DocState } from "@doriface/protocol/layout";
import { OWN_LINE, waitOn } from "../roster/line-wait.ts";
import { availableActions } from "./shell-actions.ts";
import { LAYOUT_LOADING, layoutFreeze } from "./use-layout-docs.ts";

// New tab on a reachable machine whose layout takes no edits starts its terminal all the same: the terminal is kept on
// this screen (keepHere) until the layout takes it. Only a line that is down holds New tab, whatever its layout last said
// (#2455, #2569, #5085).

const WHY = "build-box is offline";
const loading: DocState = { phase: "loading" };
const unreadable: DocState = { phase: "unreadable", reason: "a newer format", version: 3 };
const unavailable: DocState = { phase: "unavailable", reason: "the read timed out" };
const ready: DocState = { phase: "ready", doc: { spaces: [] }, version: 1 };

describe("layoutFreeze: why a machine's layout takes no edits", () => {
  test("a connected machine's layout is frozen while it loads or cannot be read", () => {
    expect(layoutFreeze("connected", loading, WHY, true)).toBe(LAYOUT_LOADING);
    expect(layoutFreeze("connected", unreadable, WHY, true)).toContain("a newer format");
    expect(layoutFreeze(undefined, loading, LAYOUT_LOADING, true)).toBe(LAYOUT_LOADING);
  });

  test("a layout read before takes edits through a dropped line, which sends them once it is back", () => {
    expect(layoutFreeze("reconnecting", ready, WHY, true)).toBeNull();
    expect(layoutFreeze("connected", ready, WHY, false)).toBeNull();
  });

  test("a failed read is made again by the next edit over a live line (#2436), and says why over a dropped one", () => {
    expect(layoutFreeze("connected", unavailable, WHY, true)).toBeNull();
    expect(layoutFreeze("connected", unavailable, WHY, false)).toBe(unavailable.reason);
    expect(layoutFreeze("reconnecting", unavailable, WHY, true)).toBe(unavailable.reason);
  });

  test("a machine past its grace says its row's reason, whatever document it last held", () => {
    for (const state of ["unreachable", "connecting", "needs_login"])
      for (const doc of [ready, loading, undefined]) expect(layoutFreeze(state, doc, WHY, true)).toBe(WHY);
  });
});

describe("waitOn: what a start on a machine waits for", () => {
  const own = { why: "Not connected", looksOff: false };
  const box = { why: WHY, looksOff: true };

  test("its own machine's line, and no other's", () => {
    const waits = new Map([
      [OWN_LINE, null],
      ["build-box", box],
      ["studio", null],
    ]);
    expect(waitOn(waits, null)).toBeNull();
    expect(waitOn(waits, "studio")).toBeNull();
    expect(waitOn(waits, "build-box")).toEqual(box);
  });

  test("this page's line first: it carries every machine's", () => {
    const waits = new Map([
      [OWN_LINE, own],
      ["build-box", box],
      ["studio", null],
    ]);
    for (const machine of [null, "build-box", "studio"]) expect(waitOn(waits, machine)).toEqual(own);
  });

  test("a machine that is no longer listed has no line to start over", () => {
    expect(waitOn(new Map([[OWN_LINE, null]]), "gone")).toEqual({ why: "the machine is offline", looksOff: true });
  });
});

const listed = (readOnly: string | null, newWait: string | null) =>
  availableActions("desktop", true, readOnly, undefined, false, false, newWait);

describe("the palette's New tab and splits follow the line, while renames still follow the layout", () => {
  test("a reachable frozen layout offers New tab but not Rename tab", () => {
    const actions = listed(LAYOUT_LOADING, null);
    expect(actions.find(({ id }) => id === "tab.new")).toEqual({ id: "tab.new" });
    expect(actions.find(({ id }) => id === "tab.rename")?.unavailable).toBe(LAYOUT_LOADING);
  });

  test("an offline machine lists New tab as unavailable with why", () => {
    for (const shell of ["desktop", "phone"] as const) {
      const actions = availableActions(shell, true, WHY, undefined, false, false, WHY);
      expect(actions.find(({ id }) => id === "tab.new")?.unavailable).toBe(WHY);
    }
  });

  test("a split says the line's reason before the layout's own", () => {
    const why = (actions: ReturnType<typeof listed>) =>
      actions.find(({ id }) => id === "pane.split:right")?.unavailable;
    expect(why(listed(LAYOUT_LOADING, WHY))).toBe(WHY);
    expect(why(listed(LAYOUT_LOADING, null))).toBe(LAYOUT_LOADING);
    expect(why(listed(null, null))).toBeUndefined();
  });
});
