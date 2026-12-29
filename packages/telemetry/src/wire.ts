import {
  type ClientForgetResult,
  isCrashIdConsent,
  isRecord,
  type TelemetryConsentState,
  type TelemetryGateReason,
  type TelemetryPreferences,
  type TelemetryStatus,
} from "./types.ts";

const isConsent = (value: unknown): value is TelemetryConsentState =>
  value === "unset" || value === "accepted" || value === "declined";

const GATE_REASONS: readonly TelemetryGateReason[] = [
  "allowed",
  "feature_disabled",
  "ci_or_test",
  "env_disabled",
  "consent_unset",
  "opted_out",
];

const isGateReason = (value: unknown): value is TelemetryGateReason => GATE_REASONS.some((reason) => reason === value);

/** Parses full telemetry preferences received across a process boundary (IPC, loopback HTTP). */
export function parseTelemetryPreferences(body: unknown): TelemetryPreferences | undefined {
  if (!isRecord(body)) return undefined;
  const { consent, analyticsEnabled, crashReportingEnabled, crashId, updatedAt } = body;
  if (!isConsent(consent) || typeof analyticsEnabled !== "boolean" || typeof crashReportingEnabled !== "boolean") {
    return undefined;
  }
  if (updatedAt !== undefined && typeof updatedAt !== "string") return undefined;
  return {
    consent,
    analyticsEnabled,
    crashReportingEnabled,
    ...(isCrashIdConsent(crashId) ? { crashId } : {}),
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
}

/** Parses a `TelemetryStatus` received across a process boundary (IPC, loopback HTTP). */
export function parseTelemetryStatus(body: unknown): TelemetryStatus | undefined {
  if (!isRecord(body)) return undefined;
  const preferences = parseTelemetryPreferences(body);
  const { featureEnabled, analyticsAllowed, sentryAllowed, gateReason, ciOrTest, envDisabled, sentryEnvDisabled } =
    body;
  const { queuedCount, hasInstallId, endpoint } = body;
  if (
    preferences === undefined ||
    typeof featureEnabled !== "boolean" ||
    typeof analyticsAllowed !== "boolean" ||
    typeof sentryAllowed !== "boolean" ||
    !isGateReason(gateReason) ||
    typeof ciOrTest !== "boolean" ||
    typeof envDisabled !== "boolean" ||
    typeof sentryEnvDisabled !== "boolean" ||
    typeof queuedCount !== "number" ||
    typeof hasInstallId !== "boolean" ||
    typeof endpoint !== "string"
  ) {
    return undefined;
  }
  return {
    featureEnabled,
    analyticsAllowed,
    sentryAllowed,
    gateReason,
    consent: preferences.consent,
    analyticsEnabled: preferences.analyticsEnabled,
    crashReportingEnabled: preferences.crashReportingEnabled,
    ...(preferences.crashId === undefined ? {} : { crashId: preferences.crashId }),
    ciOrTest,
    envDisabled,
    sentryEnvDisabled,
    queuedCount,
    hasInstallId,
    endpoint,
  };
}

/** Parses a `ClientForgetResult` received across a process boundary (IPC, loopback HTTP). */
export function parseClientForgetResult(body: unknown): ClientForgetResult | undefined {
  if (!isRecord(body)) return undefined;
  const { kind, hadInstallId, purgedQueueCount, remoteScheduled, localAction, deadlineDays } = body;
  if (typeof purgedQueueCount !== "number") return undefined;
  if (kind === "forgotten") {
    if (
      typeof hadInstallId !== "boolean" ||
      typeof remoteScheduled !== "boolean" ||
      (localAction !== "none" && localAction !== "deleted" && localAction !== "rotated")
    ) {
      return undefined;
    }
    return {
      kind,
      hadInstallId,
      purgedQueueCount,
      remoteScheduled,
      ...(typeof deadlineDays === "number" ? { deadlineDays } : {}),
      localAction,
    };
  }
  if (kind === "remote_failed" && isRecord(body["remoteOutcome"])) {
    return { kind, hadInstallId: true, purgedQueueCount, remoteOutcome: { kind: "unavailable" } };
  }
  return undefined;
}
