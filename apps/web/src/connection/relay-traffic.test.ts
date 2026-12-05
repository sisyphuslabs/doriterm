import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import { captureRelayTraffic, RELAY_TRAFFIC_STORAGE_KEY, resolveRelayTraffic } from "./relay-traffic.ts";

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("web client relay traffic opt-in (#3463)", () => {
  test("returns undefined for normal users with no bridge, query, or saved opt-in", () => {
    expect(resolveRelayTraffic({}, memoryStorage())).toBeUndefined();
  });

  test("captureRelayTraffic saves test/internal and clears on off", () => {
    const storage = memoryStorage();
    expect(captureRelayTraffic("?traffic=internal", storage)).toBe("internal");
    expect(storage.getItem(RELAY_TRAFFIC_STORAGE_KEY)).toBe("internal");
    expect(resolveRelayTraffic({}, storage)).toBe("internal");

    expect(captureRelayTraffic("?traffic=test", storage)).toBe("test");
    expect(storage.getItem(RELAY_TRAFFIC_STORAGE_KEY)).toBe("test");

    expect(captureRelayTraffic("?traffic=off", storage)).toBeUndefined();
    expect(storage.getItem(RELAY_TRAFFIC_STORAGE_KEY)).toBeNull();
    expect(resolveRelayTraffic({}, storage)).toBeUndefined();
  });

  test("precedence is desktop bridge > query string > localStorage", () => {
    const storage = memoryStorage();
    storage.setItem(RELAY_TRAFFIC_STORAGE_KEY, "internal");
    expect(resolveRelayTraffic({ location: { search: "?traffic=test" } }, storage)).toBe("test");
    expect(resolveRelayTraffic({ doriface: { relayTraffic: "internal" }, location: { search: "?traffic=test" } }, storage)).toBe(
      "internal",
    );
  });

  test("ignores unrecognized values", () => {
    const storage = memoryStorage();
    expect(captureRelayTraffic("?traffic=bogus", storage)).toBeUndefined();
    expect(storage.getItem(RELAY_TRAFFIC_STORAGE_KEY)).toBeNull();
    storage.setItem(RELAY_TRAFFIC_STORAGE_KEY, "bogus");
    expect(resolveRelayTraffic({}, storage)).toBeUndefined();
  });
});
