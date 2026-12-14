import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RELAY_TRAFFIC_ENV, RELAY_TRAFFIC_FILE, resolveRelayTraffic } from "./traffic.ts";

describe("relay traffic resolution (#3463)", () => {
  test("returns undefined when nothing is set", () => {
    const dir = mkdtempSync(join(tmpdir(), "doriface-traffic-"));
    try {
      expect(resolveRelayTraffic({ env: {}, stateDir: dir })).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("prefers CLI over env over stateDir opt-in file", () => {
    const dir = mkdtempSync(join(tmpdir(), "doriface-traffic-"));
    try {
      writeFileSync(join(dir, RELAY_TRAFFIC_FILE), "internal\n");
      expect(resolveRelayTraffic({ env: {}, stateDir: dir })).toBe("internal");
      expect(resolveRelayTraffic({ env: { [RELAY_TRAFFIC_ENV]: "test" }, stateDir: dir })).toBe("test");
      expect(resolveRelayTraffic({ cli: "internal", env: { [RELAY_TRAFFIC_ENV]: "test" }, stateDir: dir })).toBe(
        "internal",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("rejects unknown values from CLI, env, or opt-in file", () => {
    const dir = mkdtempSync(join(tmpdir(), "doriface-traffic-"));
    try {
      expect(() => resolveRelayTraffic({ cli: "prod", env: {} })).toThrow("--relay-traffic");
      expect(() => resolveRelayTraffic({ env: { [RELAY_TRAFFIC_ENV]: "other" } })).toThrow(RELAY_TRAFFIC_ENV);
      writeFileSync(join(dir, RELAY_TRAFFIC_FILE), "invalid\n");
      expect(() => resolveRelayTraffic({ env: {}, stateDir: dir })).toThrow(RELAY_TRAFFIC_FILE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
