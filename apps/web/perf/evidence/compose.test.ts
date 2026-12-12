import { expect, test } from "bun:test";
import { videoRates } from "./compose.ts";

test("a slowed replay is written at its own rate when that is above 30, so no captured frame is dropped", () => {
  expect(videoRates(120, 4)).toEqual({ input: 30, output: 30 });
  expect(videoRates(120, 2)).toEqual({ input: 60, output: 60 });
  expect(videoRates(120, 8)).toEqual({ input: 15, output: 30 });
});
