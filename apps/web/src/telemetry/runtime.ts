import { Capacitor } from "@capacitor/core";
import type { TelemetryAttributes, TelemetryEnv, TelemetryOsType } from "@doriface/telemetry";
import { useSyncExternalStore } from "react";
import type { ConnectionState } from "../connection/store.ts";
import { desktopTelemetryBackend } from "../desktop/telemetry-bridge.ts";
import { isNativeShell } from "../native/shell.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { browserTelemetryBackend } from "./browser-backend.ts";
import { TelemetryConsentStore, type TelemetryConsentSnapshot, type TelemetryForgetAnswer } from "./consent.ts";
import {
  clampAttemptCount,
  clampDurationSeconds,
  clampLatencyMs,
  type CloseCategory,
  closeCategoryOf,
  meshOutcomeFromCloseCode,
  pairErrorFromCloseCode,
  safeServiceVersion,
  sessionTransportOf,
} from "./event-mapping.ts";
import { isBrowserDoNotTrack, isTelemetryFeatureEnabled } from "./feature-flag.ts";

export type TrackEvent = (eventName: string, attributes: TelemetryAttributes) => void;

export function detectOsType(scope: object = globalThis): TelemetryOsType {
  const nav: unknown = Reflect.get(scope, "navigator");
  const ua = typeof nav === "object" && nav !== null ? String(Reflect.get(nav, "userAgent") ?? "") : "";
  if (isNativeShell()) {
    const cap = Capacitor.getPlatform();
    if (cap === "ios") return "ios";
    if (cap === "android") return "android";
  }
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Mac OS X|Macintosh/i.test(ua)) return "darwin";
  if (/Windows/i.test(ua)) return "windows";
  if (/Linux/i.test(ua)) return "linux";
  return "other";
}

export function detectAppVersion(scope: object = globalThis): string {
  const bridge: unknown = Reflect.get(scope, "doriface");
  const desktopVersion: unknown =
    typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "version") : undefined;
  if (typeof desktopVersion === "string" && desktopVersion !== "") return safeServiceVersion(desktopVersion);
  const envVersion = typeof import.meta.env === "object" ? String(import.meta.env["VITE_BUILD_VERSION"] ?? "") : "";
  return safeServiceVersion(envVersion);
}

function detectChannel(): string {
  if (typeof import.meta.env === "object" && import.meta.env.DEV) return "dev";
  const version = detectAppVersion();
  if (version.includes("-beta.")) return "beta";
  if (version.includes("-nightly.")) return "nightly";
  return "stable";
}

export function browserTelemetryEnv(scope: object = globalThis): TelemetryEnv {
  const env = typeof import.meta.env === "object" ? import.meta.env : undefined;
  const traffic = String(env?.["VITE_DORITERM_TRAFFIC"] ?? "");
  return {
    ...(isBrowserDoNotTrack(scope) ? { DO_NOT_TRACK: "1" } : {}),
    ...(traffic === "test" ? { DORITERM_TEST: "1" } : {}),
    ...(traffic === "internal" || (traffic === "" && env?.DEV === true) ? { DORITERM_TRAFFIC_CLASS: "internal" } : {}),
  };
}

const backend =
  desktopTelemetryBackend() ??
  browserTelemetryBackend({
    storage: guardedLocalStorage(),
    env: browserTelemetryEnv(),
    featureEnabled: isTelemetryFeatureEnabled(),
    surface: isNativeShell() ? "mobile" : "web",
    serviceVersion: detectAppVersion(),
    osType: detectOsType(),
  });

export const telemetryConsentStore = new TelemetryConsentStore(backend);

const track: TrackEvent = (eventName, attributes) => telemetryConsentStore.track(eventName, attributes);

export function startTelemetry(): void {
  telemetryConsentStore.refresh().catch((error: unknown) => console.error(`telemetry status: ${String(error)}`));
}

export function useTelemetryConsent(): TelemetryConsentSnapshot {
  return useSyncExternalStore(telemetryConsentStore.subscribe, () => telemetryConsentStore.snapshot);
}

export function trackAppLaunch(kind: "cold" | "warm" | "background" = "cold", pairedHostsCount?: number): void {
  track("omo.doriterm_app_started", {
    "omo.channel": detectChannel(),
    "omo.launch_kind": kind,
    ...(pairedHostsCount === undefined
      ? {}
      : { "omo.paired_hosts_count": Math.min(1_000, Math.max(0, Math.round(pairedHostsCount))) }),
  });
}

/** Emits `omo.doriterm_consent_decided` ONLY when usage analytics is accepted (never when declined). */
export function trackConsentDecided(source: string, analyticsEnabled: boolean, crashReportsEnabled: boolean): void {
  if (!analyticsEnabled) return;
  track("omo.doriterm_consent_decided", {
    "omo.analytics_enabled": analyticsEnabled,
    "omo.consent_source": source,
    "omo.crash_reports_enabled": crashReportsEnabled,
  });
}

export function trackPairingAttempted(method: string, outcome: string, errorCode: string, durationMs?: number): void {
  const duration = clampLatencyMs(durationMs);
  track("omo.doriterm_pairing_attempted", {
    "omo.pairing_method": method,
    "omo.outcome": outcome,
    "omo.error_code": errorCode,
    ...(duration === undefined ? {} : { "omo.duration_ms": duration }),
  });
}

export function trackPairingFailed(method: string, closeCode: number | undefined, durationMs: number): void {
  const { outcome, errorCode } = pairErrorFromCloseCode(closeCode);
  trackPairingAttempted(method, outcome, errorCode, durationMs);
}

export function trackMeshJoinFailed(closeCode: number | undefined): void {
  trackMeshAction("join", meshOutcomeFromCloseCode(closeCode));
}

export function trackMeshAction(action: string, outcome: string, memberCount?: number): void {
  track("omo.doriterm_mesh_action", {
    "omo.action": action,
    "omo.outcome": outcome,
    ...(memberCount !== undefined && memberCount >= 1
      ? { "omo.member_count": Math.min(1_000, Math.round(memberCount)) }
      : {}),
  });
}

export function forgetTelemetryData(): Promise<TelemetryForgetAnswer> {
  return telemetryConsentStore.forget();
}

/**
 * Observes a connection store's phase transitions and emits the closed-schema session events
 * (`omo.doriterm_session_connected`, `omo.doriterm_session_closed`, `omo.doriterm_session_reconnected`)
 * without ever recording host IDs, URLs, hostnames, or raw error text.
 */
export function observeConnectionTelemetry(
  store: { readonly state: ConnectionState; subscribe(listener: () => void): () => void },
  emit: TrackEvent = track,
  nowMs: () => number = () => Date.now(),
): () => void {
  let previous: ConnectionState = store.state;
  let hadOpen = previous.phase === "open";
  let openedAt: number | null = previous.phase === "open" ? nowMs() : null;
  let disconnectedAt: number | null = null;
  let reconnectAttempts = 0;
  let lastTransport = previous.phase === "open" ? sessionTransportOf(previous.path) : "relay";

  const closed = (category: CloseCategory): void => {
    const durationS = openedAt === null ? undefined : clampDurationSeconds((nowMs() - openedAt) / 1_000);
    openedAt = null;
    disconnectedAt = nowMs();
    emit("omo.doriterm_session_closed", {
      "omo.close_category": category,
      "omo.transport": lastTransport,
      ...(durationS === undefined ? {} : { "omo.duration_s": durationS }),
    });
  };

  const reconnected = (outcome: "success" | "failed", transport: string): void => {
    const recoveryMs = disconnectedAt === null ? undefined : clampLatencyMs(nowMs() - disconnectedAt);
    emit("omo.doriterm_session_reconnected", {
      "omo.attempt_count": clampAttemptCount(reconnectAttempts),
      "omo.outcome": outcome,
      "omo.transport": transport,
      ...(recoveryMs === undefined ? {} : { "omo.recovery_ms": recoveryMs }),
    });
  };

  return store.subscribe(() => {
    const next = store.state;
    if (next === previous) return;
    if (next.phase === "connecting") {
      if (hadOpen) reconnectAttempts = Math.max(reconnectAttempts, next.attempt + 1);
      // An open link goes straight to a new attempt only when this client started over (new settings, another machine).
      if (previous.phase === "open") closed("client_closed");
    } else if (next.phase === "open" && previous.phase !== "open") {
      const transport = sessionTransportOf(next.path);
      lastTransport = transport;
      const latency = clampLatencyMs(next.connectMs);
      emit("omo.doriterm_session_connected", {
        "omo.is_reconnect": hadOpen,
        "omo.transport": transport,
        ...(latency === undefined ? {} : { "omo.latency_ms": latency }),
        ...(next.kex === undefined ? {} : { "omo.kex": next.kex }),
      });
      if (hadOpen) reconnected("success", transport);
      hadOpen = true;
      openedAt = nowMs();
      disconnectedAt = null;
      reconnectAttempts = 0;
    } else if (next.phase === "failed") {
      if (previous.phase === "open") closed(closeCategoryOf(next.drop?.code, next.drop?.byClient));
      if (next.retryInMs === null && hadOpen && previous.phase !== "failed") {
        reconnected("failed", lastTransport);
        disconnectedAt = null;
        reconnectAttempts = 0;
      }
    }
    previous = next;
  });
}
