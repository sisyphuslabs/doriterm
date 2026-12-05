import { expect, test } from "bun:test";
import { formatBytes, relayUsageKindWord } from "./relay-usage.ts";

test("byte counts read in 1000s, one decimal under 10", () => {
  expect([0, 999, 1000, 1234, 12_345, 9_999_999, 2_500_000_000].map(formatBytes)).toEqual([
    "0 B",
    "999 B",
    "1.0 kB",
    "1.2 kB",
    "12 kB",
    "10 MB",
    "2.5 GB",
  ]);
});

test("a row's kind reads in words, and a kind a newer host added reads as itself", () => {
  expect(relayUsageKindWord("hc")).toBe("Terminal");
  expect(relayUsageKindWord("mesh")).toBe("Mesh sync");
  expect(relayUsageKindWord("later-kind")).toBe("later-kind");
});
