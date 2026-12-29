import { dirname } from "node:path";
import {
  buildPropagatedTelemetryEnv,
  type ClientForgetResult,
  DEFAULT_TELEMETRY_PREFERENCES,
  type ForgetOptions,
  isCrashIdConsent,
  isRecord,
  parseClientForgetResult,
  parseTelemetryStatus,
  type PreferencesStore,
  type TelemetryConsentState,
  TelemetryClient,
  type TelemetryEnv,
  type TelemetryPreferences,
  type TelemetryStatus,
} from "@doriface/telemetry";
import {
  CRASH_ID_FILENAME,
  detectHostArch,
  detectOsType,
  DiskTelemetryQueue,
  FileInstallIdStore,
  sha256Hex,
} from "@doriface/telemetry/node";
import type { LocalHostEndpoint } from "../shared/bridge.ts";
import type { DesktopHostSync } from "../shared/telemetry.ts";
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
  const crashId = isCrashIdConsent(saved["crashId"]) ? saved["crashId"] : undefined;
  const updatedAt = typeof saved["updatedAt"] === "string" ? saved["updatedAt"] : undefined;
  return {
    consent,
    analyticsEnabled,
    crashReportingEnabled,
    ...(crashId === undefined ? {} : { crashId }),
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
  const status = parseTelemetryStatus(await response.json().catch(() => null));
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
  const result = parseClientForgetResult(await response.json().catch(() => null));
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

/** The Desktop preferences file as the shared SDK's preferences store, so app and Host read one saved choice. */
export function desktopPreferencesStore(file: string, log: Log = console.error): PreferencesStore {
  return {
    read: () => readSavedDesktopTelemetry(file, log),
    write: (preferences) => saveDesktopTelemetry(file, preferences, log),
  };
}

/** Desktop's one telemetry client: renderer events reach the collector only through it, after its consent gate. */
export function createDesktopTelemetryClient(input: {
  readonly file: string;
  readonly serviceVersion: string;
  readonly env: TelemetryEnv;
}): TelemetryClient {
  const stateDir = dirname(input.file);
  return new TelemetryClient({
    surface: "desktop",
    serviceVersion: input.serviceVersion,
    osType: detectOsType(),
    hostArch: detectHostArch(),
    env: input.env,
    installIdStore: new FileInstallIdStore(stateDir),
    crashIdStore: new FileInstallIdStore(stateDir, CRASH_ID_FILENAME),
    queue: new DiskTelemetryQueue(stateDir),
    preferencesStore: desktopPreferencesStore(input.file),
    hashInstallId: sha256Hex,
  });
}

/** Saves preferences and reports whether the running bundled Host took them. */
export async function syncDesktopTelemetry(
  file: string,
  preferences: TelemetryPreferences,
  endpoint: LocalHostEndpoint | undefined,
): Promise<DesktopHostSync> {
  const answer = await propagateDesktopTelemetryToHost({ file, preferences, endpoint });
  if (answer === undefined) return { state: "idle" };
  return answer.state === "ok" ? { state: "synced" } : answer;
}

/** Erases the running bundled Host's telemetry identity; false when no Host is running or it refused. */
export async function forgetHostTelemetry(endpoint: LocalHostEndpoint | undefined): Promise<boolean> {
  if (endpoint === undefined) return false;
  const answer = await requestHostTelemetryForget(endpoint);
  return answer.state === "ok" && answer.result.kind === "forgotten";
}
