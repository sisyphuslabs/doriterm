import { afterEach, describe, expect, test } from "bun:test";
import { registeredGridHoldSignals } from "../terminal/grid-hold.ts";
import {
  isSidebarMoving,
  onSidebarMoving,
  setSidebarMoving,
  setSidebarSliding,
  SIDEBAR_MOVE,
  SIDEBAR_SLIDE,
} from "./sidebar-moving.ts";

const SLIDE = { name: "slide" };
const RAIL = { name: "rail" };
const EDGE = { name: "edge" };

afterEach(() => {
  setSidebarMoving(SLIDE, false);
  setSidebarMoving(RAIL, false);
  setSidebarMoving(EDGE, false);
  setSidebarSliding(false);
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

  test("the slide pins every grid, apart from an edge drag a local grid follows, and is heard though a drag is on", () => {
    expect(registeredGridHoldSignals().has(SIDEBAR_SLIDE)).toBe(true);
    expect([SIDEBAR_MOVE.live, SIDEBAR_SLIDE.live]).toEqual([true, false]);
    const heard: (readonly [boolean, boolean])[] = [];
    const stop = onSidebarMoving(() => heard.push([SIDEBAR_MOVE.active(), SIDEBAR_SLIDE.active()]));

    setSidebarMoving(EDGE, true);
    setSidebarSliding(true);
    setSidebarMoving(EDGE, false);
    setSidebarSliding(false);
    expect(heard).toEqual([
      [true, false],
      [true, true],
      [false, true],
      [false, false],
    ]);
    stop();
  });
});
