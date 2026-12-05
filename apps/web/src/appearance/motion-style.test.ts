import { DURATION, STYLE_TOKENS } from "@doriface/ui";
import { expect, test } from "bun:test";
import { motionVariables } from "./motion-style.ts";

test("Snappy writes every duration of its set over tokens.css's, in ms", () => {
  const variables = motionVariables("snappy");
  expect(Object.keys(variables).toSorted()).toEqual(
    Object.keys(DURATION)
      .map((key) => `--duration-${key}`)
      .toSorted(),
  );
  expect(variables["--duration-spring-screen"]).toBe(`${STYLE_TOKENS.snappy.duration["spring-screen"]}ms`);
  expect(variables["--duration-micro"]).toBe("90ms");
});

test("Natural and Off write nothing: tokens.css's durations are Natural's, and Off cross-fades on them", () => {
  expect(motionVariables("natural")).toEqual({});
  expect(motionVariables("off")).toEqual({});
});
