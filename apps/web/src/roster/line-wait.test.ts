import { expect, test } from "bun:test";
import { type Line, LOOKS_OFF_MS, stepLines, waitOf } from "./line-wait.ts";

/** One line through its drops and returns: [ms, why it is down or null], then whether it waits and looks off at `at`. */
function after(moves: readonly (readonly [number, string | null])[], at: number) {
  const lines = moves.reduce<ReadonlyMap<string, Line>>(
    (held, [now, why]) => stepLines(held, new Map([["studio", why]]), now),
    new Map(),
  );
  return waitOf(lines.get("studio"), at);
}
const WHY = "Reconnecting to studio";

test("a line that is up holds nothing", () => {
  expect(after([[0, null]], 60_000)).toBeNull();
});

test("a dropped line holds at once, looks off after a second and a half, and lets go with the line", () => {
  expect(
    after(
      [
        [0, null],
        [10_000, WHY],
      ],
      10_000,
    ),
  ).toEqual({ why: WHY, looksOff: false });
  expect(
    after(
      [
        [0, null],
        [10_000, WHY],
      ],
      10_000 + LOOKS_OFF_MS - 1,
    ),
  ).toEqual({ why: WHY, looksOff: false });
  expect(
    after(
      [
        [0, null],
        [10_000, WHY],
      ],
      10_000 + LOOKS_OFF_MS,
    ),
  ).toEqual({ why: WHY, looksOff: true });
  expect(
    after(
      [
        [0, null],
        [10_000, WHY],
        [12_000, null],
      ],
      12_000,
    ),
  ).toBeNull();
});

test("a line that flaps is one outage: a return shorter than that starts no new second and a half", () => {
  const flapping = Array.from({ length: 6 }, (_, at): readonly [number, string | null] => [
    10_000 + at * 400,
    at % 2 === 0 ? WHY : null,
  ]);
  // Down at 10.0, 10.8 and 11.6 s, up for 0.4 s in between.
  expect(after([[0, null], ...flapping.slice(0, 4)], 11_500)).toBeNull();
  expect(after([[0, null], ...flapping.slice(0, 5)], 11_600)).toEqual({ why: WHY, looksOff: true });
});

test("a line that held for a second and a half starts a new outage with its next drop", () => {
  const moves = [
    [0, null],
    [10_000, WHY],
    [13_000, null],
    [13_000 + LOOKS_OFF_MS, WHY],
  ] as const;
  expect(after(moves, 13_000 + LOOKS_OFF_MS)).toEqual({ why: WHY, looksOff: false });
});

test("a machine first seen down looks off at once: there is no short drop to wait out", () => {
  expect(after([[5_000, "build-box is offline"]], 5_000)).toEqual({ why: "build-box is offline", looksOff: true });
});

test("the reason follows the line within one outage", () => {
  const moves = [
    [0, null],
    [1_000, "build-box is reconnecting"],
    [80_000, "build-box is offline"],
  ] as const;
  expect(after(moves, 80_000)).toEqual({ why: "build-box is offline", looksOff: true });
});

test("a line no longer listed is forgotten", () => {
  const held = stepLines(new Map(), new Map([["studio", WHY]]), 0);
  expect(stepLines(held, new Map(), 1).size).toBe(0);
});
