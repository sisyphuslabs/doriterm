import {
  buildPropagatedTelemetryEnv,
  type ClientForgetResult,
  DEFAULT_TELEMETRY_PREFERENCES,
  type ForgetOptions,
  isRecord,
  type TelemetryConsentState,
  type TelemetryEnv,
  type TelemetryPreferences,
  type TelemetryStatus,
} from "@doriface/telemetry";
import type { LocalHostEndpoint } from "../shared/bridge.ts";
import { type Log, readSaved, writeSaved } from "./window-state.ts";

export const DESKTOP_TELEMETRY_FILE = "telemetry.json";
const DEFAULT_TIMEOUT_MS = 10_000;

export type HostTelemetryAnswer =
  | { readonly state: "ok"; readonly status: TelemetryStatus }
  | { readonly state: "unavailable"; readonly reason: string };

export type HostTelemetryForgetAnswer =
  | { readonly state: "ok"; readonly result: ClientForgetResult }
  | { readonly state: "unavailable"; readonly reason: string };

const isConsent = (value: unknown): value is TelemetryConsentState =>
  value === "unset" || value === "accepted" || value === "declined";

export function readSavedDesktopTelemetry(file: string, log: Log = console.error): TelemetryPreferences {
  const saved = readSaved(file, log);
  if (!isRecord(saved)) return { ...DEFAULT_TELEMETRY_PREFERENCES };
  const consent = isConsent(saved["consent"]) ? saved["consent"] : "unset";
  const analyticsEnabled = typeof saved["analyticsEnabled"] === "boolean" ? saved["analyticsEnabled"] : false;
  const crashReportingEnabled =
    typeof saved["crashReportingEnabled"] === "boolean" ? saved["crashReportingEnabled"] : false;
  const updatedAt = typeof saved["updatedAt"] === "string" ? saved["updatedAt"] : undefined;
  return {
    consent,
    analyticsEnabled,
    crashReportingEnabled,
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
}

export function saveDesktopTelemetry(file: string, preferences: TelemetryPreferences, log: Log = console.error): void {
  writeSaved(file, preferences, log);
}

/**
 * Propagates Desktop's saved telemetry preferences and process opt-out environment (`DORITERM_DISABLE_TELEMETRY`,
 * `DORITERM_DISABLE_SENTRY`, `DO_NOT_TRACK`) to the bundled `doriface-host` child process.
 */
export function hostTelemetryChildEnv(
  baseEnv: TelemetryEnv,
  preferences: TelemetryPreferences,
): Readonly<Record<string, string | undefined>> {
  return buildPropagatedTelemetryEnv(preferences, baseEnv);
}

export function telemetryEndpointUrl(endpoint: LocalHostEndpoint): string {
  const url = new URL(endpoint.url);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "/v1/telemetry";
  url.search = "";
  return url.toString();
}

export function telemetryForgetEndpointUrl(endpoint: LocalHostEndpoint): string {
  const url = new URL(endpoint.url);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "/v1/telemetry/forget";
  url.search = "";
  return url.toString();
}

function parseStatusBody(body: unknown): TelemetryStatus | undefined {
  if (!isRecord(body)) return undefined;
  const featureEnabled = body["featureEnabled"];
  const analyticsAllowed = body["analyticsAllowed"];
  const sentryAllowed = body["sentryAllowed"];
  const gateReason = body["gateReason"];
  const consent = body["consent"];
  const analyticsEnabled = body["analyticsEnabled"];
  const crashReportingEnabled = body["crashReportingEnabled"];
  const ciOrTest = body["ciOrTest"];
  const envDisabled = body["envDisabled"];
  const sentryEnvDisabled = body["sentryEnvDisabled"];
  const queuedCount = body["queuedCount"];
  const hasInstallId = body["hasInstallId"];
  const endpoint = body["endpoint"];
  if (
    typeof featureEnabled !== "boolean" ||
    typeof analyticsAllowed !== "boolean" ||
    typeof sentryAllowed !== "boolean" ||
    typeof gateReason !== "string" ||
    !isConsent(consent) ||
    typeof analyticsEnabled !== "boolean" ||
    typeof crashReportingEnabled !== "boolean" ||
    typeof ciOrTest !== "boolean" ||
    typeof envDisabled !== "boolean" ||
    typeof sentryEnvDisabled !== "boolean" ||
    typeof queuedCount !== "number" ||
    typeof hasInstallId !== "boolean" ||
    typeof endpoint !== "string"
  ) {
    return undefined;
  }
  if (
    gateReason !== "allowed" &&
    gateReason !== "feature_disabled" &&
    gateReason !== "ci_or_test" &&
    gateReason !== "env_disabled" &&
    gateReason !== "consent_unset" &&
    gateReason !== "opted_out"
  ) {
    return undefined;
  }
  return {
    featureEnabled,
    analyticsAllowed,
    sentryAllowed,
    gateReason,
    consent,
    analyticsEnabled,
    crashReportingEnabled,
    ciOrTest,
    envDisabled,
    sentryEnvDisabled,
    queuedCount,
    hasInstallId,
    endpoint,
  };
}

function parseForgetBody(body: unknown): ClientForgetResult | undefined {
  if (!isRecord(body)) return undefined;
  if (body["kind"] === "forgotten") {
    const hadInstallId = body["hadInstallId"];
    const purgedQueueCount = body["purgedQueueCount"];
    const remoteScheduled = body["remoteScheduled"];
    const localAction = body["localAction"];
    const deadlineDays = body["deadlineDays"];
    if (
      typeof hadInstallId === "boolean" &&
      typeof purgedQueueCount === "number" &&
      typeof remoteScheduled === "boolean" &&
      (localAction === "none" || localAction === "deleted" || localAction === "rotated")
    ) {
      return {
        kind: "forgotten",
        hadInstallId,
        purgedQueueCount,
        remoteScheduled,
        ...(typeof deadlineDays === "number" ? { deadlineDays } : {}),
        localAction,
      };
    }
  }
  if (body["kind"] === "remote_failed") {
    const purgedQueueCount = body["purgedQueueCount"];
    const remoteOutcome = body["remoteOutcome"];
    if (typeof purgedQueueCount === "number" && isRecord(remoteOutcome) && typeof remoteOutcome["kind"] === "string") {
      return {
        kind: "remote_failed",
        hadInstallId: true,
        purgedQueueCount,
        remoteOutcome: { kind: "unavailable" },
      };
    }
  }
  return undefined;
}

export async function requestHostTelemetry(
  endpoint: LocalHostEndpoint,
  update?: Partial<TelemetryPreferences>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<HostTelemetryAnswer> {
  let response: Response;
  try {
    response = await fetch(telemetryEndpointUrl(endpoint), {
      headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      ...(update === undefined ? { method: "GET" } : { method: "PUT", body: JSON.stringify(update) }),
    });
  } catch (error) {
    return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
  if (!response.ok) return { state: "unavailable", reason: `host answered ${response.status}` };
  const status = parseStatusBody(await response.json().catch(() => null));
  return status === undefined
    ? { state: "unavailable", reason: "host returned an unreadable telemetry status" }
    : { state: "ok", status };
}

export async function requestHostTelemetryForget(
  endpoint: LocalHostEndpoint,
  options: Omit<ForgetOptions, "signal"> = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<HostTelemetryForgetAnswer> {
  let response: Response;
  try {
    response = await fetch(telemetryForgetEndpointUrl(endpoint), {
      method: "POST",
      headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
      body: JSON.stringify(options),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
  }
  const result = parseForgetBody(await response.json().catch(() => null));
  if (result === undefined) return { state: "unavailable", reason: `host answered ${response.status}` };
  return { state: "ok", result };
}

/**
 * Persists Desktop telemetry preferences locally and propagates them live to the running bundled Host daemon so
 * opting out immediately purges the Host's offline telemetry queue without waiting for a restart.
 */
export async function propagateDesktopTelemetryToHost(input: {
  readonly file: string;
  readonly preferences: TelemetryPreferences;
  readonly endpoint?: LocalHostEndpoint | undefined;
  readonly log?: Log | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<HostTelemetryAnswer | undefined> {
  saveDesktopTelemetry(input.file, input.preferences, input.log);
  if (input.endpoint === undefined) return undefined;
  return requestHostTelemetry(input.endpoint, input.preferences, input.timeoutMs);
}
