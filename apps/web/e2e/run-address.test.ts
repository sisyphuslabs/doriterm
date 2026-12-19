import { expect, test } from "bun:test";
import { runAddress } from "./run-address.ts";

test("hc run returns a terminal address alongside other fields", () => {
  expect(runAddress('{"address":"t42","name":"shell"}')).toBe("t42");
});

test("a missing or invalid address fails at launch instead of becoming a selector", () => {
  for (const reply of [null, 1, {}, [], { address: null }, { address: 42 }, { address: "" }, { address: " " }]) {
    expect(() => runAddress(JSON.stringify(reply))).toThrow("no terminal address");
  }
  expect(() => runAddress("invalid")).toThrow(SyntaxError);
});
