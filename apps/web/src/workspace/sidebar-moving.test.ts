import { afterEach, describe, expect, test } from "bun:test";
import { registeredGridHoldSignals } from "../terminal/grid-hold.ts";
import { isSidebarMoving, onSidebarMoving, setSidebarMoving, SIDEBAR_MOVE } from "./sidebar-moving.ts";

const SLIDE = { name: "slide" };
const RAIL = { name: "rail" };
const EDGE = { name: "edge" };

afterEach(() => {
  setSidebarMoving(SLIDE, false);
  setSidebarMoving(RAIL, false);
  setSidebarMoving(EDGE, false);
});

describe("sidebar-moving hold signal (#3586)", () => {
  test("notifies only on idle <-> moving transitions and keeps moving until the last source finishes", () => {
    const states: boolean[] = [];
    const stop = onSidebarMoving(() => states.push(isSidebarMoving()));

    expect(isSidebarMoving()).toBe(false);
    expect(SIDEBAR_MOVE.active()).toBe(false);
    expect(registeredGridHoldSignals().has(SIDEBAR_MOVE)).toBe(true);

    setSidebarMoving(SLIDE, true);
    setSidebarMoving(SLIDE, true);
    expect(states).toEqual([true]);

    setSidebarMoving(RAIL, true);
    setSidebarMoving(EDGE, true);
    expect(states).toEqual([true]);

    setSidebarMoving(SLIDE, false);
    expect(isSidebarMoving()).toBe(true);
    expect(states).toEqual([true]);

    setSidebarMoving(RAIL, false);
    expect(isSidebarMoving()).toBe(true);
    expect(states).toEqual([true]);

    setSidebarMoving(EDGE, false);
    setSidebarMoving(EDGE, false);
    expect(isSidebarMoving()).toBe(false);
    expect(states).toEqual([true, false]);

    stop();
    setSidebarMoving(SLIDE, true);
    expect(states).toEqual([true, false]);
  });
});
