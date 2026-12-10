import type {
  TelemetryEnv,
  TelemetryGateReason,
  TelemetryGateResult,
  TelemetryPreferences,
  TelemetryTrafficClass,
} from "./types.ts";

export const DEFAULT_OTLP_ENDPOINT = "https://t.omo.dev";

/**
 * Client product telemetry is available by default now that the collector serves the schema pin and the public
 * privacy/telemetry notice pages are live. Nothing is sent until the person opts in (consent gate), and
 * `DORITERM_DISABLE_TELEMETRY`, `DO_NOT_TRACK` and CI/test environments still turn it off.
 */
export const DEFAULT_TELEMETRY_FEATURE_FLAG = true;

const TRUTHY_VALUES = new Set(["1", "true", "yes"]);
const FALSY_VALUES = new Set(["0", "false", "no"]);

const CI_ENV_KEYS = [
  "CI",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "BUILDKITE",
  "CIRCLECI",
  "JENKINS_URL",
  "TF_BUILD",
  "VITEST",
  "JEST_WORKER_ID",
  "PLAYWRIGHT_TEST",
  "DORITERM_TEST",
  "DORIFACE_TEST",
] as const;

const normalized = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim().toLowerCase();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
};

const isTruthy = (value: string | undefined): boolean => {
  const v = normalized(value);
  return v !== undefined && TRUTHY_VALUES.has(v);
};

const isFalsy = (value: string | undefined): boolean => {
  const v = normalized(value);
  return v !== undefined && FALSY_VALUES.has(v);
};

const isPresentNonFalse = (value: string | undefined): boolean => {
  const v = normalized(value);
  return v !== undefined && !FALSY_VALUES.has(v);
};

export function isCiOrTestEnv(env: TelemetryEnv): boolean {
  if (normalized(env["NODE_ENV"]) === "test" || normalized(env["BUN_ENV"]) === "test") return true;
  return CI_ENV_KEYS.some((key) => isPresentNonFalse(env[key]));
}

export function resolveTrafficClass(env: TelemetryEnv): TelemetryTrafficClass {
  if (isCiOrTestEnv(env)) return "test";
  if (normalized(env["DORITERM_TRAFFIC_CLASS"]) === "internal" || isTruthy(env["DORITERM_INTERNAL"])) {
    return "internal";
  }
  return "product";
}

/**
 * Explicit opt-out env variables for product analytics.
 * Note: `OTEL_SDK_DISABLED=true` stops analytics everywhere; `DORITERM_DISABLE_SENTRY` only disables Sentry.
 */
export function isAnalyticsDisabledByEnv(env: TelemetryEnv): boolean {
  return (
    isTruthy(env["DORITERM_DISABLE_TELEMETRY"]) ||
    isTruthy(env["OMO_DISABLE_TELEMETRY"]) ||
    isTruthy(env["DO_NOT_TRACK"]) ||
    normalized(env["OTEL_SDK_DISABLED"]) === "true" ||
    isFalsy(env["DORITERM_SEND_ANONYMOUS_TELEMETRY"]) ||
    isFalsy(env["OMO_SEND_ANONYMOUS_TELEMETRY"])
  );
}

/** Explicit opt-out env variables for Sentry crash reporting. */
export function isSentryDisabledByEnv(env: TelemetryEnv): boolean {
  return (
    isTruthy(env["DORITERM_DISABLE_SENTRY"]) ||
    isTruthy(env["DORITERM_DISABLE_TELEMETRY"]) ||
    isTruthy(env["DO_NOT_TRACK"])
  );
}

/**
 * Resolves the collector base URL. Generic `OTEL_EXPORTER_OTLP_*` variables are deliberately ignored so an unrelated
 * machine-wide OpenTelemetry setup never redirects product telemetry.
 */
export function resolveOtlpEndpoint(env: TelemetryEnv, configured?: string): string {
  const candidate =
    env["DORITERM_TELEMETRY_ENDPOINT"]?.trim() ||
    env["OMO_TELEMETRY_ENDPOINT"]?.trim() ||
    configured?.trim() ||
    DEFAULT_OTLP_ENDPOINT;
  if (!URL.canParse(candidate)) return DEFAULT_OTLP_ENDPOINT;
  const parsed = new URL(candidate);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return DEFAULT_OTLP_ENDPOINT;
  return candidate.replace(/\/+$/u, "");
}

export function isFeatureEnabled(env: TelemetryEnv, configured?: boolean): boolean {
  if (configured !== undefined) return configured;
  if (isTruthy(env["DORITERM_TELEMETRY_ENABLED"])) return true;
  return DEFAULT_TELEMETRY_FEATURE_FLAG;
}

export interface TelemetryGateInput {
  readonly env: TelemetryEnv;
  readonly preferences: TelemetryPreferences;
  readonly featureEnabled?: boolean | undefined;
}

export function evaluateTelemetryGate(input: TelemetryGateInput): TelemetryGateResult {
  const ciOrTest = isCiOrTestEnv(input.env);
  const envDisabled = isAnalyticsDisabledByEnv(input.env);
  const sentryEnvDisabled = isSentryDisabledByEnv(input.env);
  const featureOn = isFeatureEnabled(input.env, input.featureEnabled);

  const sentryAllowed =
    !ciOrTest &&
    !sentryEnvDisabled &&
    input.preferences.consent === "accepted" &&
    input.preferences.crashReportingEnabled;

  let reason: TelemetryGateReason = "allowed";
  if (!featureOn) reason = "feature_disabled";
  else if (ciOrTest) reason = "ci_or_test";
  else if (envDisabled) reason = "env_disabled";
  else if (input.preferences.consent === "unset") reason = "consent_unset";
  else if (input.preferences.consent === "declined" || !input.preferences.analyticsEnabled) reason = "opted_out";

  return {
    analyticsAllowed: reason === "allowed",
    sentryAllowed,
    reason,
    ciOrTest,
    envDisabled,
    sentryEnvDisabled,
  };
}

/**
 * Computes the telemetry environment variables that Desktop passes to its bundled `doriface-host` child process.
 * Marks `DORITERM_BUNDLED_HOST=1` so the bundled daemon suppresses the standalone CLI notice banner, and propagates
 * `DORITERM_DISABLE_TELEMETRY`, `DORITERM_DISABLE_SENTRY`, and `DO_NOT_TRACK` consistently.
 */
export function buildPropagatedTelemetryEnv(
  preferences: TelemetryPreferences,
  baseEnv: TelemetryEnv,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {
    ...baseEnv,
    DORITERM_BUNDLED_HOST: "1",
  };
  const dnt = isTruthy(baseEnv["DO_NOT_TRACK"]);
  if (dnt) out["DO_NOT_TRACK"] = "1";

  const analyticsOff =
    dnt ||
    isAnalyticsDisabledByEnv(baseEnv) ||
    preferences.consent === "declined" ||
    (preferences.consent === "accepted" && !preferences.analyticsEnabled);

  const sentryOff =
    dnt ||
    isSentryDisabledByEnv(baseEnv) ||
    preferences.consent === "declined" ||
    (preferences.consent === "accepted" && !preferences.crashReportingEnabled);

  if (analyticsOff) out["DORITERM_DISABLE_TELEMETRY"] = "1";
  else delete out["DORITERM_DISABLE_TELEMETRY"];

  if (sentryOff) out["DORITERM_DISABLE_SENTRY"] = "1";
  else delete out["DORITERM_DISABLE_SENTRY"];

  return out;
}
