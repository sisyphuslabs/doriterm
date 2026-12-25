import type { DoritermSurface, DoritermTrafficClass } from "@doriface/telemetry-schema";

export type TelemetryPrimitive = string | number | boolean;
export type TelemetryAttributes = Readonly<Record<string, TelemetryPrimitive>>;

export type TelemetryConsentState = "unset" | "accepted" | "declined";
/** Whether crash reports may carry their random id: absent until asked, \"declined\" once asked and told no. */
export type CrashIdConsent = "agreed" | "declined";
export type TelemetrySurface = DoritermSurface;
export type TelemetryTrafficClass = DoritermTrafficClass;
export type TelemetryOsType = "darwin" | "linux" | "windows" | "ios" | "android" | "other";
export type TelemetryHostArch = "amd64" | "arm64" | "x86" | "arm32" | "other";
export type TelemetrySdkLanguage = "nodejs" | "webjs";

export type TelemetryEnv = Readonly<Record<string, string | undefined>>;

export interface TelemetryPreferences {
  readonly consent: TelemetryConsentState;
  readonly analyticsEnabled: boolean;
  readonly crashReportingEnabled: boolean;
  /** Absent until the one-time question is answered; turning crash reports off clears it. */
  readonly crashId?: CrashIdConsent | undefined;
  readonly updatedAt?: string | undefined;
}

export const DEFAULT_TELEMETRY_PREFERENCES: TelemetryPreferences = {
  consent: "unset",
  analyticsEnabled: false,
  crashReportingEnabled: false,
};

export type TelemetryGateReason =
  "allowed" | "feature_disabled" | "ci_or_test" | "env_disabled" | "consent_unset" | "opted_out";

export interface TelemetryGateResult {
  readonly analyticsAllowed: boolean;
  readonly sentryAllowed: boolean;
  readonly reason: TelemetryGateReason;
  readonly ciOrTest: boolean;
  readonly envDisabled: boolean;
  readonly sentryEnvDisabled: boolean;
}

export interface QueuedTelemetryRecord {
  readonly id: string;
  readonly timeMs: number;
  readonly eventName: string;
  readonly attributes: TelemetryAttributes;
}

export interface TelemetryQueue {
  enqueue(record: QueuedTelemetryRecord): void;
  peekBatch(limit: number): readonly QueuedTelemetryRecord[];
  remove(ids: readonly string[]): void;
  purge(): void;
  size(): number;
}

export interface InstallIdStore {
  read(): string | undefined;
  readOrCreate(): string;
  remove(): void;
  rotate(): string;
}

export interface PreferencesStore {
  read(): TelemetryPreferences;
  write(preferences: TelemetryPreferences): void;
}

export interface TelemetryStatus {
  readonly featureEnabled: boolean;
  readonly analyticsAllowed: boolean;
  readonly sentryAllowed: boolean;
  readonly gateReason: TelemetryGateReason;
  readonly consent: TelemetryConsentState;
  readonly analyticsEnabled: boolean;
  readonly crashReportingEnabled: boolean;
  /** The saved answer to the crash id question, absent when never asked. */
  readonly crashId?: CrashIdConsent | undefined;
  readonly ciOrTest: boolean;
  readonly envDisabled: boolean;
  readonly sentryEnvDisabled: boolean;
  readonly queuedCount: number;
  readonly hasInstallId: boolean;
  readonly endpoint: string;
}

export type TrackResult =
  | { readonly kind: "queued"; readonly id: string }
  | { readonly kind: "dropped"; readonly reason: TelemetryGateReason }
  | { readonly kind: "invalid"; readonly error: string };

export type FlushResult =
  | { readonly kind: "flushed"; readonly sent: number; readonly remaining: number }
  | { readonly kind: "empty" }
  | { readonly kind: "disabled"; readonly reason: TelemetryGateReason; readonly purged: number }
  | { readonly kind: "deferred"; readonly remaining: number }
  | { readonly kind: "withdrawn"; readonly purged: number };

export type ForgetOutcome =
  | { readonly kind: "scheduled"; readonly deadlineDays: number }
  | { readonly kind: "rate_limited"; readonly retryAfterMs: number | undefined }
  | { readonly kind: "invalid_install_id" }
  | { readonly kind: "unavailable"; readonly status?: number | undefined };

export type ClientForgetResult =
  | {
      readonly kind: "forgotten";
      readonly hadInstallId: boolean;
      readonly purgedQueueCount: number;
      readonly remoteScheduled: boolean;
      readonly deadlineDays?: number | undefined;
      readonly localAction: "none" | "deleted" | "rotated";
    }
  | {
      readonly kind: "remote_failed";
      readonly hadInstallId: true;
      readonly purgedQueueCount: number;
      readonly remoteOutcome: Exclude<ForgetOutcome, { readonly kind: "scheduled" }>;
    };

export const INSTALL_ID_PATTERN = /^[0-9a-f]{64}$/u;

export const isInstallId = (value: unknown): value is string =>
  typeof value === "string" && INSTALL_ID_PATTERN.test(value);

export const isCrashIdConsent = (value: unknown): value is CrashIdConsent => value === "agreed" || value === "declined";

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
