import { expect, test } from "bun:test";
import { formatBytes, parseRelayUsageDoc, relayUsageKindWord } from "./relay-usage.ts";

const usage = {
  since: "2026-12-01T00:00:00.000Z",
  recent: [{ peer: "cGhvbmU", name: "phone", kind: "hc", relay: "wss://relay.example", received: 10, sent: 4 }],
  quarters: [{ at: "2026-12-01T09:00:00.000Z", received: 10, sent: 4 }],
  days: [{ day: "2026-12-01", received: 10, sent: 4 }],
};

test("a host's relay usage document reads with its count, or with none for a host that keeps no uplink", () => {
  expect(parseRelayUsageDoc({ v: 1, self: "h", usage })).toEqual({ v: 1, self: "h", usage });
  expect(parseRelayUsageDoc({ v: 1, self: "h", usage: null, later: true })).toEqual({ v: 1, self: "h", usage: null });
});

test("a relay usage document of another version or form is refused, and an empty one is no document", () => {
  expect(parseRelayUsageDoc({ v: 2, self: "h", usage })).toBeUndefined();
  expect(parseRelayUsageDoc({ v: 1, self: "h", usage: { ...usage, days: "x" } })).toBeUndefined();
  expect(parseRelayUsageDoc(null)).toBeUndefined();
});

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

test("a count that rounds up to 1000 of a unit reads as 1.0 of the next", () => {
  expect([999_499, 999_500, 999_999, 999_950_000, 999_999_999_999].map(formatBytes)).toEqual([
    "999 kB",
    "1.0 MB",
    "1.0 MB",
    "1.0 GB",
    "1.0 TB",
  ]);
});

test("a row's kind reads in words, and a kind a newer host added reads as itself", () => {
  expect(relayUsageKindWord("hc")).toBe("Terminal");
  expect(relayUsageKindWord("mesh")).toBe("Mesh sync");
  expect(relayUsageKindWord("later-kind")).toBe("later-kind");
});
