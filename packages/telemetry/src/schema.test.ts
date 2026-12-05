import { describe, expect, test } from "bun:test";
import {
  DEFAULT_DORITERM_SCHEMA,
  isForbiddenKey,
  RELAY_DAILY_COUNTS_EVENT,
  RELAY_DISTINCT_ID,
  validateEvent,
  validateResource,
} from "./schema.ts";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_HASH = "a".repeat(64);
const VALID_INSTANCE = "b".repeat(32);

describe("closed telemetry schema validation (aligned with T1 artifact)", () => {
  test("accepts valid closed events and resource attributes", () => {
    const resource = validateResource(DEFAULT_DORITERM_SCHEMA, {
      "service.name": "doriterm",
      "service.version": "0.1.38",
      "service.instance.id": VALID_INSTANCE,
      "os.type": "darwin",
      "host.arch": "arm64",
      "omo.install.hash": VALID_HASH,
      "omo.ci": false,
      "omo.surface": "host",
      "omo.schema.version": 1,
      "telemetry.sdk.name": "opentelemetry",
      "telemetry.sdk.language": "nodejs",
      "telemetry.sdk.version": "0.1.0",
    });
    expect(resource.ok).toBe(true);

    const event = validateEvent(DEFAULT_DORITERM_SCHEMA, "omo.doriterm_host_started", {
      "log.record.uid": VALID_UUID,
      "omo.traffic": "product",
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    expect(event.ok).toBe(true);
  });

  test("rejects unknown events, relay aggregate collisions, unknown attributes, and forbidden keys", () => {
    expect(
      validateEvent(DEFAULT_DORITERM_SCHEMA, "omo.relay_daily_counts", {
        "log.record.uid": VALID_UUID,
        "omo.traffic": "product",
      }).ok,
    ).toBe(false);

    expect(
      validateEvent(DEFAULT_DORITERM_SCHEMA, "omo.doriterm_host_started", {
        "log.record.uid": VALID_UUID,
        "omo.traffic": "product",
        "omo.launch_mode": "standalone",
        "omo.mesh_enabled": false,
        "omo.paired_devices_count": 0,
        "omo.extra": "nope",
      }).ok,
    ).toBe(false);

    for (const key of [
      "$os",
      "email",
      "user_email",
      "pty_output",
      "shell_command",
      "home_path",
      "relay_token",
      "pair_code",
      "authorization",
      "ip_address",
      "room_id",
      "hostname",
      "distinct_id",
    ]) {
      expect(isForbiddenKey(key)).toBe(true);
    }

    // Disjoint from relay HLL aggregate identity and event name.
    const hashPattern = new RegExp(DEFAULT_DORITERM_SCHEMA.resource["omo.install.hash"]?.pattern ?? "");
    expect(hashPattern.test(RELAY_DISTINCT_ID)).toBe(false);
    expect(Object.keys(DEFAULT_DORITERM_SCHEMA.events)).not.toContain(`omo.${RELAY_DAILY_COUNTS_EVENT}`);
  });

  test("rejects enum violations, out-of-range numbers, non-integers, and missing required attributes", () => {
    expect(
      validateEvent(DEFAULT_DORITERM_SCHEMA, "omo.doriterm_host_started", {
        "log.record.uid": VALID_UUID,
        "omo.traffic": "product",
        "omo.launch_mode": "arbitrary-text",
        "omo.mesh_enabled": false,
        "omo.paired_devices_count": 0,
      }).ok,
    ).toBe(false);

    expect(
      validateEvent(DEFAULT_DORITERM_SCHEMA, "omo.doriterm_session_closed", {
        "log.record.uid": VALID_UUID,
        "omo.traffic": "product",
        "omo.close_category": "normal",
        "omo.transport": "relay",
        "omo.duration_s": -1,
      }).ok,
    ).toBe(false);

    expect(
      validateEvent(DEFAULT_DORITERM_SCHEMA, "omo.doriterm_session_closed", {
        "log.record.uid": VALID_UUID,
        "omo.traffic": "product",
        "omo.close_category": "normal",
        "omo.transport": "relay",
        "omo.duration_s": 12.5,
      }).ok,
    ).toBe(false);

    expect(
      validateEvent(DEFAULT_DORITERM_SCHEMA, "omo.doriterm_host_started", {
        "log.record.uid": VALID_UUID,
        "omo.traffic": "product",
        "omo.launch_mode": "standalone",
      }).ok,
    ).toBe(false);
  });
});
