import { describe, expect, test } from "bun:test";
import {
  buildPropagatedTelemetryEnv,
  DEFAULT_OTLP_ENDPOINT,
  DEFAULT_TELEMETRY_FEATURE_FLAG,
  evaluateTelemetryGate,
  isAnalyticsDisabledByEnv,
  isCiOrTestEnv,
  isSentryDisabledByEnv,
  resolveOtlpEndpoint,
  resolveTrafficClass,
} from "./env.ts";
import type { TelemetryPreferences } from "./types.ts";

const ACCEPTED: TelemetryPreferences = {
  consent: "accepted",
  analyticsEnabled: true,
  crashReportingEnabled: true,
};

const UNSET: TelemetryPreferences = {
  consent: "unset",
  analyticsEnabled: false,
  crashReportingEnabled: false,
};

const DECLINED: TelemetryPreferences = {
  consent: "declined",
  analyticsEnabled: false,
  crashReportingEnabled: false,
};

describe("telemetry env and gate policy", () => {
  test("feature flag defaults ON; a build that turns it off blocks analytics even with accepted consent", () => {
    expect(DEFAULT_TELEMETRY_FEATURE_FLAG).toBe(true);
    expect(evaluateTelemetryGate({ env: {}, preferences: ACCEPTED }).analyticsAllowed).toBe(true);
    const gate = evaluateTelemetryGate({ env: {}, preferences: ACCEPTED, featureEnabled: false });
    expect(gate.analyticsAllowed).toBe(false);
    expect(gate.reason).toBe("feature_disabled");
  });

  test("zero-send before first-run consent choice even when feature flag is enabled", () => {
    const gate = evaluateTelemetryGate({
      env: {},
      preferences: UNSET,
      featureEnabled: true,
    });
    expect(gate.analyticsAllowed).toBe(false);
    expect(gate.sentryAllowed).toBe(false);
    expect(gate.reason).toBe("consent_unset");
  });

  test("declined consent or disabled toggle blocks analytics", () => {
    const declined = evaluateTelemetryGate({ env: {}, preferences: DECLINED, featureEnabled: true });
    expect(declined.analyticsAllowed).toBe(false);
    expect(declined.reason).toBe("opted_out");

    const analyticsOff = evaluateTelemetryGate({
      env: {},
      preferences: { consent: "accepted", analyticsEnabled: false, crashReportingEnabled: true },
      featureEnabled: true,
    });
    expect(analyticsOff.analyticsAllowed).toBe(false);
    expect(analyticsOff.sentryAllowed).toBe(true);
    expect(analyticsOff.reason).toBe("opted_out");
  });

  test("respects DORITERM_DISABLE_TELEMETRY, OMO_DISABLE_TELEMETRY, DO_NOT_TRACK, OTEL_SDK_DISABLED", () => {
    const disableCases: readonly Readonly<Record<string, string>>[] = [
      { DORITERM_DISABLE_TELEMETRY: "1" },
      { DORITERM_DISABLE_TELEMETRY: "true" },
      { DORITERM_DISABLE_TELEMETRY: "YES" },
      { OMO_DISABLE_TELEMETRY: "1" },
      { DO_NOT_TRACK: "1" },
      { DO_NOT_TRACK: "true" },
      { OTEL_SDK_DISABLED: "true" },
      { DORITERM_SEND_ANONYMOUS_TELEMETRY: "0" },
      { DORITERM_SEND_ANONYMOUS_TELEMETRY: "false" },
    ];
    for (const env of disableCases) {
      expect(isAnalyticsDisabledByEnv(env)).toBe(true);
      const gate = evaluateTelemetryGate({ env, preferences: ACCEPTED, featureEnabled: true });
      expect(gate.analyticsAllowed).toBe(false);
      expect(gate.reason).toBe("env_disabled");
    }
  });

  test("DORITERM_DISABLE_SENTRY disables crash reporting independently of analytics", () => {
    expect(isSentryDisabledByEnv({ DORITERM_DISABLE_SENTRY: "1" })).toBe(true);
    expect(isAnalyticsDisabledByEnv({ DORITERM_DISABLE_SENTRY: "1" })).toBe(false);

    const gate = evaluateTelemetryGate({
      env: { DORITERM_DISABLE_SENTRY: "1" },
      preferences: ACCEPTED,
      featureEnabled: true,
    });
    expect(gate.analyticsAllowed).toBe(true);
    expect(gate.sentryAllowed).toBe(false);
  });

  test("CI and test environments automatically disable telemetry and classify traffic as test", () => {
    const ciEnvs: readonly Readonly<Record<string, string>>[] = [
      { CI: "true" },
      { GITHUB_ACTIONS: "true" },
      { NODE_ENV: "test" },
      { BUN_ENV: "test" },
      { VITEST: "1" },
      { JEST_WORKER_ID: "2" },
      { PLAYWRIGHT_TEST: "1" },
      { DORITERM_TEST: "1" },
      { DORIFACE_TEST: "1" },
    ];
    for (const env of ciEnvs) {
      expect(isCiOrTestEnv(env)).toBe(true);
      expect(resolveTrafficClass(env)).toBe("test");
      const gate = evaluateTelemetryGate({ env, preferences: ACCEPTED, featureEnabled: true });
      expect(gate.analyticsAllowed).toBe(false);
      expect(gate.sentryAllowed).toBe(false);
      expect(gate.reason).toBe("ci_or_test");
    }
    expect(resolveTrafficClass({ DORITERM_TRAFFIC_CLASS: "internal" })).toBe("internal");
    expect(resolveTrafficClass({})).toBe("product");
  });

  test("resolveOtlpEndpoint defaults to t.omo.dev and ignores generic OTEL_EXPORTER_OTLP_ENDPOINT", () => {
    expect(resolveOtlpEndpoint({})).toBe(DEFAULT_OTLP_ENDPOINT);
    expect(resolveOtlpEndpoint({ OTEL_EXPORTER_OTLP_ENDPOINT: "https://attacker.example" })).toBe(
      DEFAULT_OTLP_ENDPOINT,
    );
    expect(resolveOtlpEndpoint({ DORITERM_TELEMETRY_ENDPOINT: "https://staging.t.omo.dev///" })).toBe(
      "https://staging.t.omo.dev",
    );
    expect(resolveOtlpEndpoint({ OMO_TELEMETRY_ENDPOINT: "https://collector.example/" })).toBe(
      "https://collector.example",
    );
  });

  test("buildPropagatedTelemetryEnv propagates opt-outs and bundled marker to child host", () => {
    const optedOut = buildPropagatedTelemetryEnv(DECLINED, { PATH: "/usr/bin" });
    expect(optedOut["DORITERM_BUNDLED_HOST"]).toBe("1");
    expect(optedOut["DORITERM_DISABLE_TELEMETRY"]).toBe("1");
    expect(optedOut["DORITERM_DISABLE_SENTRY"]).toBe("1");

    const dnt = buildPropagatedTelemetryEnv(ACCEPTED, { DO_NOT_TRACK: "1" });
    expect(dnt["DO_NOT_TRACK"]).toBe("1");
    expect(dnt["DORITERM_DISABLE_TELEMETRY"]).toBe("1");
    expect(dnt["DORITERM_DISABLE_SENTRY"]).toBe("1");

    const analyticsOnly = buildPropagatedTelemetryEnv(
      { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false },
      {},
    );
    expect(analyticsOnly["DORITERM_DISABLE_TELEMETRY"]).toBeUndefined();
    expect(analyticsOnly["DORITERM_DISABLE_SENTRY"]).toBe("1");
  });
});
