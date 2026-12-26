import { describe, expect, test } from "bun:test";
import { parseTelemetryPreferences, parseTelemetryStatus } from "./wire.ts";

const BASE = { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true } as const;
const STATUS = {
  ...BASE,
  featureEnabled: true,
  analyticsAllowed: true,
  sentryAllowed: true,
  gateReason: "allowed",
  ciOrTest: false,
  envDisabled: false,
  sentryEnvDisabled: false,
  queuedCount: 0,
  hasInstallId: false,
  endpoint: "https://t.omo.dev",
} as const;

describe("crash id consent on the wire", () => {
  test("round trips absent, agreed and declined", () => {
    expect(parseTelemetryPreferences(BASE)).toEqual(BASE);
    expect(parseTelemetryPreferences({ ...BASE, crashId: "agreed" })).toEqual({ ...BASE, crashId: "agreed" });
    expect(parseTelemetryPreferences({ ...BASE, crashId: "declined" })).toEqual({ ...BASE, crashId: "declined" });
  });

  test("an unknown crash id reads as never asked without invalidating the preferences", () => {
    for (const garbage of ["maybe", 1, null, {}, true]) {
      expect(parseTelemetryPreferences({ ...BASE, crashId: garbage })).toEqual(BASE);
    }
  });

  test("a status without crashId stays valid; one with it carries the answer, and garbage reads as absent", () => {
    const absent = parseTelemetryStatus(STATUS);
    expect(absent).toBeDefined();
    expect(absent !== undefined && "crashId" in absent).toBe(false);
    expect(parseTelemetryStatus({ ...STATUS, crashId: "agreed" })).toMatchObject({ crashId: "agreed" });
    expect(parseTelemetryStatus({ ...STATUS, crashId: "declined" })).toMatchObject({ crashId: "declined" });
    expect(parseTelemetryStatus({ ...STATUS, crashId: "bogus" })?.crashId).toBeUndefined();
  });
});
