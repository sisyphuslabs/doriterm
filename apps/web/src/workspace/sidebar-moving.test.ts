import { afterEach, describe, expect, test } from "bun:test";
import { registeredGridHoldSignals } from "../terminal/grid-hold.ts";
import {
  isSidebarMoving,
  onSidebarMoving,
  SIDEBAR_DRAG,
  SIDEBAR_MOVE,
  setSidebarDragging,
  setSidebarMoving,
} from "./sidebar-moving.ts";

const SLIDE = { name: "slide" };
const RAIL = { name: "rail" };
const EDGE = { name: "edge" };

afterEach(() => {
  setSidebarMoving(SLIDE, false);
  setSidebarMoving(RAIL, false);
  setSidebarMoving(EDGE, false);
  setSidebarDragging(false);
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

  test("the edge drag is a live hold of its own, and the slide or rail transition a pinning one (#3741)", () => {
    expect(SIDEBAR_DRAG.live).toBe(true);
    expect(SIDEBAR_MOVE.live).toBe(false);
    expect(registeredGridHoldSignals().has(SIDEBAR_DRAG)).toBe(true);
    let heard = 0;
    const stop = onSidebarMoving(() => (heard += 1));

    setSidebarDragging(true);
    setSidebarDragging(true);
    expect([SIDEBAR_DRAG.active(), SIDEBAR_MOVE.active(), isSidebarMoving(), heard]).toEqual([true, false, true, 1]);

    // A drag that crosses into the rail plays its transition: that part pins, the drag goes on live after it.
    setSidebarMoving(RAIL, true);
    expect([SIDEBAR_DRAG.active(), SIDEBAR_MOVE.active()]).toEqual([true, true]);
    setSidebarMoving(RAIL, false);
    expect([SIDEBAR_DRAG.active(), SIDEBAR_MOVE.active()]).toEqual([true, false]);

    setSidebarDragging(false);
    expect([SIDEBAR_DRAG.active(), isSidebarMoving()]).toEqual([false, false]);

    setSidebarMoving(SLIDE, true);
    expect([SIDEBAR_DRAG.active(), SIDEBAR_MOVE.active()]).toEqual([false, true]);
    stop();
  });
});
