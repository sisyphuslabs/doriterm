import { expect, test } from "bun:test";
import { GridHold } from "./grid-hold.ts";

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
  hold.start();
  expect(steps).toEqual(["hold", "pin"]);
  hold.end();
  expect(steps).toEqual(["hold", "pin"]);
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin"]);
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
});

test("a second drag started before the first has settled keeps the hold, and only its own end settles", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start();
  hold.end();
  hold.start();
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin"]);
  hold.end();
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
});

test("a drag started between the unpin and the release pins again and keeps the host held", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start();
  hold.end();
  nextFrame();
  hold.start();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "pin"]);
  hold.end();
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "pin", "unpin", "release"]);
});

test("a terminal that goes mid-drag gives back its pin and hold at once, and the settle that was due does nothing", () => {
  const { hold, steps, nextFrame } = recorded();
  hold.start();
  hold.end();
  hold.dispose();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
  nextFrame();
  nextFrame();
  expect(steps).toEqual(["hold", "pin", "unpin", "release"]);
});
