import { expect, test } from "bun:test";
import { saidConnected } from "./proof.ts";

const page = (...states: [number, string][]) => states.map(([at, what]) => ({ at, what, unsent: false }));
const away = [{ from: 100_000, to: 163_000 }];

test("ten seconds of Connected after the cut, then other words until the return, prove the line", () => {
  expect(saidConnected(page([90_000, "Connected"], [110_000, "Reconnecting…"], [164_000, "Connected"]), away)).toEqual(
    [],
  );
  expect(saidConnected(page([100_050, "Connected"], [110_000, "Reconnecting…"]), away)).toEqual([]);
});
test("Connected all the time, or again while the line is away, does not", () => {
  expect(saidConnected(page([90_000, "Connected"]), away, 170_000)).toHaveLength(1);
  expect(
    saidConnected(page([90_000, "Connected"], [100_100, "says nothing"], [100_500, "Connected"], [101_000, "x"]), away),
  ).toHaveLength(1);
});
test("a line still away at the end counts too", () => {
  expect(
    saidConnected(page([90_000, "Connected"]), [{ from: 100_000, to: Number.POSITIVE_INFINITY }], 120_000),
  ).toHaveLength(1);
});
