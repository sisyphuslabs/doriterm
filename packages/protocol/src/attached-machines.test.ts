import { expect, test } from "bun:test";
import { cutsOffIn } from "./attached-machines.ts";

const doc = { v: 1, self: "host-a", machines: [{ name: "box", cutsOff: true }, { name: "old" }] };

test("only a member's own document says that its line to a machine is cut off (#5322)", () => {
  expect(cutsOffIn(doc, "host-a", "box")).toBe(true);
  expect(cutsOffIn(doc, "host-a", "old")).toBe(false);
  expect(cutsOffIn(doc, "host-a", "gone")).toBe(false);
  expect(cutsOffIn(doc, "host-b", "box")).toBe(false);
  expect(cutsOffIn({ ...doc, v: 2 }, "host-a", "box")).toBe(false);
  expect(cutsOffIn({ ...doc, machines: [{ name: "box", cutsOff: "yes" }, null] }, "host-a", "box")).toBe(false);
  expect(cutsOffIn(null, "host-a", "box")).toBe(false);
});
