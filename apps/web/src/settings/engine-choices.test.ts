import { expect, test } from "bun:test";
import { engineChoices, shownEngine } from "./engine-choices.ts";

test("a browser offers On device, Browser and Soniox; the desktop app has no Browser to offer", () => {
  expect(engineChoices(false).map((choice) => choice.label)).toEqual(["On device", "Browser", "Soniox"]);
  expect(engineChoices(true).map((choice) => choice.label)).toEqual(["On device", "Soniox"]);
});

test("the segment shows a stored engine the page can run", () => {
  expect(shownEngine("ask", false)).toBe("service");
  expect(shownEngine("service", false)).toBe("service");
  expect(shownEngine("device", false)).toBe("device");
  expect(shownEngine("soniox", false)).toBe("soniox");
  for (const engine of ["ask", "service", "device"] as const) expect(shownEngine(engine, true)).toBe("device");
  expect(shownEngine("soniox", true)).toBe("soniox");
});
