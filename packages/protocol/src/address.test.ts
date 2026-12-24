import { expect, test } from "bun:test";
import { localOf, machineOf, qualify } from "./address.ts";

test.each([
  ["t7", undefined, "t7"],
  ["build/t7", "build", "t7"],
  ["build/a/b", "build", "a/b"],
])("splits %s at its first slash and puts it back together", (address, machine, local) => {
  expect(machineOf(address)).toBe(machine);
  expect(localOf(address)).toBe(local);
  expect(qualify(local, machine)).toBe(address);
});

test("a null machine is the asked core", () => {
  expect(qualify("t7", null)).toBe("t7");
});
