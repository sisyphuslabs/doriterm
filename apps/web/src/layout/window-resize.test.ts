import { expect, test } from "bun:test";
import { EDGE_SETTLE_MS, WINDOW_SETTLE_MS, WindowResize, settleAfter } from "./window-resize.ts";

/** A window whose width the test sets, and timers and frames the test runs. */
function rig(start: number) {
  let width = start;
  let hidden = false;
  let orientation = "portrait-primary";
  const due: { readonly ms: number; readonly run: () => void }[] = [];
  const frames: (() => void)[] = [];
  const resize = new WindowResize({
    width: () => width,
    away: () => hidden,
    orientation: () => orientation,
    after: (ms, run) => void due.push({ ms, run }),
    frame: (run) => void frames.push(run),
  });
  const seen: string[] = [];
  resize.subscribe(() => seen.push(resize.moving ? "step" : "grids settled"));
  resize.onShape(() => seen.push("shape settled"));
  resize.onImmediate(() => seen.push("immediate"));
  return {
    resize,
    seen,
    hide: (out: boolean) => {
      hidden = out;
    },
    to: (next: number) => {
      width = next;
      resize.resized();
    },
    turn: (next: number, to: string) => {
      width = next;
      orientation = to;
      resize.resized();
    },
    /** The quiet periods asked for so far, in order. */
    waits: () => due.map((timer) => timer.ms),
    runTimers: () => {
      for (const timer of due.splice(0)) timer.run();
    },
    runFrames: () => {
      while (frames.length > 0) frames.shift()?.();
    },
  };
}

test("a sweep across widths is one gesture: every step is seen, the shape settles once, then the grids", () => {
  const window = rig(1180);
  for (const width of [1100, 780, 586, 375]) window.to(width);
  expect([window.resize.shapeHeld, window.resize.moving]).toEqual([true, true]);
  window.runTimers();
  expect([window.resize.shapeHeld, window.resize.moving]).toEqual([false, true]);
  window.runFrames();
  expect(window.seen).toEqual(["step", "step", "step", "step", "shape settled", "grids settled"]);
  expect(window.resize.moving).toBe(false);
});

test("a settle overtaken by a later step does nothing: only the newest generation settles", () => {
  const window = rig(1180);
  window.to(780);
  window.to(586);
  // The first step's timer fires after the second step: it is stale and settles nothing.
  window.runTimers();
  window.runFrames();
  expect(window.seen).toEqual(["step", "step", "shape settled", "grids settled"]);
});

test("a step between the shape's settle and the grids' keeps the grids held for the new gesture", () => {
  const window = rig(1180);
  window.to(780);
  window.runTimers();
  window.to(1180);
  window.runFrames();
  expect(window.resize.moving).toBe(true);
  window.runTimers();
  window.runFrames();
  expect(window.seen).toEqual(["step", "shape settled", "step", "shape settled", "grids settled"]);
});

test("a stop right at the phone/desktop edge waits longer before it settles: a pause there swaps no shell (#3581)", () => {
  const window = rig(1180);
  window.to(780);
  window.to(604);
  window.to(375);
  expect(window.waits()).toEqual([WINDOW_SETTLE_MS, EDGE_SETTLE_MS, WINDOW_SETTLE_MS]);
});

test("only widths within the edge band wait longer; a Split View half (586) settles at the usual pace", () => {
  expect([594, 600, 605].map(settleAfter)).toEqual([EDGE_SETTLE_MS, EDGE_SETTLE_MS, EDGE_SETTLE_MS]);
  expect([586, 615, 375, 1180].map(settleAfter)).toEqual([
    WINDOW_SETTLE_MS,
    WINDOW_SETTLE_MS,
    WINDOW_SETTLE_MS,
    WINDOW_SETTLE_MS,
  ]);
  expect(EDGE_SETTLE_MS).toBeGreaterThan(WINDOW_SETTLE_MS);
});

test("a change of height alone (a soft keyboard) is passed on at once, with no gesture", () => {
  const window = rig(390);
  window.to(390);
  expect(window.seen).toEqual(["immediate"]);
  expect(window.resize.moving).toBe(false);
});

test("a phone turned on its side is passed on at once: the terminal takes its new width with no hold (#3588)", () => {
  const window = rig(390);
  window.turn(844, "landscape-primary");
  expect(window.seen).toEqual(["immediate"]);
  expect([window.resize.shapeHeld, window.resize.moving]).toEqual([false, false]);
  window.turn(390, "portrait-primary");
  expect(window.seen).toEqual(["immediate", "immediate"]);
});

test("a width change with no turn of the screen is still a gesture, after a rotation as before it", () => {
  const window = rig(1024);
  window.turn(1366, "landscape-primary");
  window.to(678);
  expect(window.seen).toEqual(["immediate", "step"]);
  expect(window.resize.moving).toBe(true);
});

test("a resize while the page is out of view is passed on at once: nobody watches it move (#2987)", () => {
  const window = rig(390);
  window.hide(true);
  window.to(360);
  expect(window.seen).toEqual(["immediate"]);
  expect(window.resize.moving).toBe(false);
  window.hide(false);
  window.to(360);
  expect(window.seen).toEqual(["immediate", "immediate"]);
});
