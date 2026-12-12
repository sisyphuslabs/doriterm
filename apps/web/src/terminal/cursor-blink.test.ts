import { describe, expect, test } from "bun:test";
import {
  type BlinkState,
  CursorBlink,
  type CursorKind,
  type CursorState,
  cursorBlinks,
  cursorKind,
} from "./cursor-blink.ts";
import type { FrameTimer } from "./output-pacer.ts";

const idle: BlinkState = {
  focused: true,
  blinkAsked: false,
  steadyAsked: false,
  programBlinks: true,
  hidden: false,
};

describe("cursorBlinks: wterm's rule for a blinking cursor", () => {
  test("a focused terminal whose program asks for a blinking cursor blinks", () => {
    expect(cursorBlinks(idle)).toBe(true);
  });

  test.each([
    ["not focused", { focused: false }],
    ["the config asks for a steady cursor", { steadyAsked: true }],
    ["the program's cursor is steady", { programBlinks: false }],
    ["a composition or a prediction hides the cursor", { hidden: true }],
  ])("%s: no blink", (_, change) => {
    expect(cursorBlinks({ ...idle, ...change })).toBe(false);
  });

  test("the config's blink wins over a program's steady cursor", () => {
    expect(cursorBlinks({ ...idle, blinkAsked: true, programBlinks: false })).toBe(true);
  });
});

describe("cursorKind: which drawing the blinking cursor takes", () => {
  test.each([
    ["block", false, "block"],
    [undefined, false, "block"],
    ["block", true, "hollow"],
    [undefined, true, "hollow"],
    ["bar", false, "line"],
    ["underline", false, "line"],
    // The config's hollow rule leaves a bar and an underline to the line.
    ["bar", true, "line"],
    ["underline", true, "line"],
  ] as const)("shape %p, hollow %p: %p", (shape, hollow, kind) => {
    expect(cursorKind(shape, hollow)).toBe(kind);
  });
});

/** Animation frames that come only when the test runs them: each run takes the frames booked so far. */
function manualFrames() {
  let due: (() => void)[] = [];
  const frame: FrameTimer = (run) => {
    due.push(run);
    return () => {
      due = due.filter((entry) => entry !== run);
    };
  };
  const run = (): void => {
    const now = due;
    due = [];
    for (const entry of now) entry();
  };
  return { frame, run, booked: () => due.length };
}

/** A blink over a terminal whose state the test sets, counting reads; `shown` is every kind it drew (null: none). */
function blink(initial: Partial<CursorState> = {}) {
  const frames = manualFrames();
  const state: { current: CursorState } = { current: { ...idle, kind: "block", ...initial } };
  const shown: (CursorKind | null)[] = [];
  let reads = 0;
  const cursor = new CursorBlink(
    () => {
      reads++;
      return state.current;
    },
    (kind) => shown.push(kind),
    frames.frame,
  );
  const set = (change: Partial<CursorState>): void => {
    state.current = { ...state.current, ...change };
  };
  return { cursor, frames, set, shown, reads: () => reads };
}

// The blink is a compositor animation: this decides only whether it runs and in which drawing, and only when asked.
describe("CursorBlink: shows the blinking cursor's kind, and nothing runs on a clock", () => {
  test("a cursor that does not blink is never shown", () => {
    const { cursor, shown } = blink({ focused: false });
    cursor.decide();
    expect(shown).toEqual([]);
    expect(cursor.blinking).toBe(false);
  });

  test("a blinking cursor is shown once in its kind, and a decide that changes nothing draws nothing", () => {
    const { cursor, shown } = blink();
    cursor.decide();
    cursor.decide();
    expect(shown).toEqual(["block"]);
    expect(cursor.blinking).toBe(true);
  });

  test("the state is read only when asked: never between two decides", () => {
    const { cursor, reads } = blink();
    cursor.decide();
    expect(reads()).toBe(1);
    cursor.decide();
    expect(reads()).toBe(2);
  });

  test("a cursor that stops blinking is taken away, and stop ends a blink for good", () => {
    const { cursor, set, shown } = blink();
    cursor.decide();
    set({ focused: false });
    cursor.decide();
    expect(shown).toEqual(["block", null]);
    set({ focused: true });
    cursor.decide();
    cursor.stop();
    expect(shown).toEqual(["block", null, "block", null]);
  });

  // A new drawing starts its blink over from the on phase (cursor-overlay.ts), as a renamed CSS animation did.
  test.each([
    ["block", "line"],
    ["line", "block"],
    ["block", "hollow"],
    ["hollow", "line"],
  ] as const)("%p to %p is shown in the new kind", (from, to) => {
    const { cursor, set, shown } = blink({ kind: from });
    cursor.decide();
    set({ kind: to });
    cursor.decide();
    expect(shown).toEqual([from, to]);
  });

  test("a cursor hidden by a composition or a prediction is taken away, and shown again after it", () => {
    const { cursor, set, shown } = blink();
    cursor.decide();
    set({ hidden: true });
    cursor.decide();
    set({ hidden: false });
    cursor.decide();
    expect(shown).toEqual(["block", null, "block"]);
  });
});

// On touch, Chromium sets :active after pointerdown (at the gesture's show-press), with no event of its own; wterm's
// CSS blinked a held, unfocused terminal from then on. So a held press takes the state again on each frame until the
// cursor blinks or the press ends, and only then.
describe("CursorBlink: a held press takes the state again each frame until the cursor blinks", () => {
  test("a press that is not :active yet blinks on the first frame after it is", () => {
    const { cursor, frames, set, shown } = blink({ focused: false });
    cursor.press();
    expect(frames.booked()).toBe(1);
    frames.run();
    expect(shown).toEqual([]);
    set({ focused: true });
    frames.run();
    expect(shown).toEqual(["block"]);
    expect(frames.booked()).toBe(0);
  });

  test("a press on a cursor that blinks already books no frame", () => {
    const { cursor, frames, shown } = blink();
    cursor.press();
    expect(shown).toEqual(["block"]);
    expect(frames.booked()).toBe(0);
  });

  test("a release ends the frames, and nothing is read after it", () => {
    const { cursor, frames, reads } = blink({ focused: false });
    cursor.press();
    frames.run();
    frames.run();
    expect(reads()).toBe(3);
    cursor.release();
    expect(frames.booked()).toBe(0);
    const released = reads();
    frames.run();
    expect(reads()).toBe(released);
    expect(cursor.blinking).toBe(false);
  });

  // A press can only bring :active, so a cursor that would not blink even focused is not followed.
  test.each<[string, Partial<CursorState>]>([
    ["the program's cursor is steady", { programBlinks: false }],
    ["the config asks for a steady cursor", { steadyAsked: true }],
    ["a composition or a prediction hides the cursor", { hidden: true }],
  ])("a press where %s books no frame", (_, state) => {
    for (const focused of [true, false]) {
      const { cursor, frames, shown } = blink({ ...state, focused });
      cursor.press();
      expect(frames.booked()).toBe(0);
      expect(shown).toEqual([]);
    }
  });

  test("a held press on a steady cursor is followed once the cursor is asked to blink", () => {
    const { cursor, frames, set, shown } = blink({ focused: false, programBlinks: false });
    cursor.press();
    expect(frames.booked()).toBe(0);
    set({ programBlinks: true });
    cursor.decide();
    expect(frames.booked()).toBe(1);
    set({ focused: true });
    frames.run();
    expect(shown).toEqual(["block"]);
    expect(frames.booked()).toBe(0);
  });

  test("after the release a change of state books no frame", () => {
    const { cursor, frames, set } = blink({ focused: false, programBlinks: false });
    cursor.press();
    cursor.release();
    set({ programBlinks: true });
    cursor.decide();
    expect(frames.booked()).toBe(0);
  });

  test("stop ends a held press's frames too", () => {
    const { cursor, frames } = blink({ focused: false });
    cursor.press();
    cursor.stop();
    expect(frames.booked()).toBe(0);
  });
});
