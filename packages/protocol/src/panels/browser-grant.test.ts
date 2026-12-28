import { describe, expect, test } from "bun:test";
import { grantOf, withEndpoint, withWaits } from "./browser-grant.ts";
import { readUiDoc, withHold } from "./ui-doc.ts";

const KEY = "a".repeat(64);
const written = {
  other: { kept: true },
  holds: {
    "local/tb1/p1": { kind: "agent", terminal: "t9", key: KEY, at: 5 },
    "local/tb2/p2": { kind: "agent", terminal: "t3" },
    "local/tb3/p3": { kind: "agent", terminal: "t4", key: "not hex" },
    "local/tb4/p4": { kind: "human", key: KEY },
  },
};

describe("an agent's grant on a browser pane", () => {
  test("is read only from an agent hold with a SHA-256 key", () => {
    const doc = readUiDoc(written);
    expect(grantOf(doc, "local/tb1/p1")).toEqual({ terminal: "t9", key: KEY });
    for (const address of ["local/tb2/p2", "local/tb3/p3", "local/tb4/p4", "local/tb9/p9"]) {
      expect(grantOf(doc, address)).toBeNull();
    }
  });

  test("the app's endpoint answers the grant it saw, keeping every other field", () => {
    const next = withEndpoint(readUiDoc(written), "local/tb1/p1", KEY, { port: 4100, app: "a1" });
    expect(next).toEqual({
      ...written,
      holds: {
        ...written.holds,
        "local/tb1/p1": { ...written.holds["local/tb1/p1"], endpoint: { port: 4100, app: "a1" } },
      },
    });
    expect(grantOf(readUiDoc(next), "local/tb1/p1")?.endpoint).toEqual({ port: 4100, app: "a1" });
    expect(withEndpoint(readUiDoc(next), "local/tb1/p1", KEY, { port: 4100, app: "a1" })).toBeNull();
  });

  test("an agent that asks while the person has a page is told once, and the endpoint takes that place", () => {
    const told = withWaits(readUiDoc(written), "local/tb1/p1", KEY);
    expect(told).toMatchObject({ holds: { "local/tb1/p1": { key: KEY, waits: "person" } } });
    expect(withWaits(readUiDoc(told), "local/tb1/p1", KEY)).toBeNull();
    expect(withWaits(readUiDoc(written), "local/tb1/p1", "b".repeat(64))).toBeNull();
    const endpoint = { port: 4100, app: "a1" };
    expect(withEndpoint(readUiDoc(told), "local/tb1/p1", KEY, endpoint)).toEqual(
      withEndpoint(readUiDoc(written), "local/tb1/p1", KEY, endpoint),
    );
  });

  test("a grant replaced or taken back in between is never answered", () => {
    const doc = readUiDoc(written);
    expect(withEndpoint(doc, "local/tb1/p1", "b".repeat(64), { port: 1, app: "a" })).toBeNull();
    const released = readUiDoc(withHold(doc, "local/tb1/p1", null));
    expect(withEndpoint(released, "local/tb1/p1", KEY, { port: 1, app: "a" })).toBeNull();
  });
});
