import { expect, test } from "bun:test";
import { GridHold, type HoldSignal, registeredGridHoldSignals, registerGridHoldSignal } from "./grid-hold.ts";

const DRAG = { name: "divider drag" };
const WINDOW = { name: "window resize" };
const LAYOUT = { name: "layout move" };

/** A hold whose steps are written down, and whose frames run only when the test says a frame has passed. */
function recorded(): { readonly hold: GridHold; readonly steps: string[]; readonly nextFrame: () => void } {
  const steps: string[] = [];
  let due: (() => void)[] = [];
  const hold = new GridHold({
    pin: () => steps.push("pin"),
    unpin: () => steps.push("unpin"),
    hold: () => steps.push("hold"),
    release: () => steps.push("release"),
    frame: (run) => void due.push(run),
  });
  const nextFrame = (): void => {
    const running = due;
    due = [];
    for (const run of running) run();
  };
  return { hold, steps, nextFrame };
}

test("a drag pins the grid and holds the host, then unpins in the next frame and releases in the one after", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start(DRAG);
  expect(steps).toEqual(["hold", "pin"]);
  hold.end(DRAG);
  expect(steps).toEqual(["hold", "pin"]);
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin"]);
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
});

test("a second drag started before the first has settled keeps the hold, and only its own end settles", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start(DRAG);
  hold.end(DRAG);
  hold.start(DRAG);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin"]);
  hold.end(DRAG);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
});

test("a drag started between the unpin and the release pins again and keeps the host held", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start(DRAG);
  hold.end(DRAG);
  nextFrame();
  hold.start(DRAG);
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "pin"]);
  hold.end(DRAG);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "pin", "unpin", "release"]);
});

test("a terminal that goes mid-drag gives back its pin and hold at once, and the settle that was due does nothing", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start(DRAG);
  hold.end(DRAG);
  hold.dispose();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
});

test("a move that ends while another still goes on settles nothing; the hold settles once the last one ends", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start(DRAG);
  hold.start(WINDOW);
  hold.end(WINDOW);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin"]);
  hold.start(LAYOUT);
  hold.end(DRAG);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin"]);
  hold.end(LAYOUT);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
});

test("an end from a source that is not moving changes nothing", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start(DRAG);
  hold.end(WINDOW);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin"]);
});

test("registerGridHoldSignal registers a shared signal once and unregisters it cleanly (#3586)", () => {
  const signal: HoldSignal = { kind: "span", active: () => false, subscribe: () => () => {} };
  const stop = registerGridHoldSignal(signal);
  const dup = registerGridHoldSignal(signal);
  expect(registeredGridHoldSignals().has(signal)).toBe(true);
  dup();
  expect(registeredGridHoldSignals().has(signal)).toBe(true);
  stop();
  expect(registeredGridHoldSignals().has(signal)).toBe(false);
});
