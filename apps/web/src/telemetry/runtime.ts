import { takeDialFallbacks } from "@doriface/relay-client";
import { useSyncExternalStore } from "react";
import { bootState } from "../connection/boot-state.ts";
import type { PageSight } from "../connection/poll-while-visible.ts";
import { type ConnectionSettings, isConfigured } from "../connection/settings.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { desktopTelemetryBackend } from "../desktop/telemetry-bridge.ts";
import { runsInstalled } from "../device/install.ts";
import { isNativeShell } from "../native/shell.ts";
import { browserStorage, guardedLocalStorage, keepsWrites } from "../storage/guarded.ts";
import { storageMarkStore } from "../storage/storage-mark.ts";
import { type BrowserTelemetryBackend, browserTelemetryBackend, followOtherTabs } from "./browser-backend.ts";
import { observeConnectionTelemetry, type TrackEvent } from "./connection-observer.ts";
import {
  type TelemetryBackend,
  TelemetryConsentStore,
  type TelemetryConsentSnapshot,
  type TelemetryForgetAnswer,
} from "./consent.ts";
import { CRASH_ID_KEY } from "./browser-stores.ts";
import { DailyOnce } from "./daily-once.ts";
import { browserTelemetryEnv, detectAppVersion, detectChannel, detectOsType } from "./environment.ts";
import { clampCount, clampLatencyMs, meshOutcomeFromCloseCode, pairErrorFromCloseCode } from "./event-mapping.ts";
import { isTelemetryFeatureEnabled } from "./feature-flag.ts";
import type { FeatureEntry } from "./feature-entry.ts";
import { displayModeOf, type StartState, startStateOf } from "./launch-facts.ts";
import { OnboardingClock } from "./onboarding-clock.ts";
import { type UsageCounter, UsageDay } from "./usage-day.ts";
import {
  followForeground,
  type SendEvent,
  sendDailyActive,
  sendFeatureUsed,
  type TelemetryFeature,
  type UsageCounts,
} from "./usage-events.ts";
import { followUsage, type UsageConnections } from "./usage-follow.ts";

export { browserTelemetryEnv };

/** The desktop app's bridge, else the page's own SDK client (also returned as `page`, which reads the shared choice). */
function chooseBackend(): { readonly backend: TelemetryBackend; readonly page?: BrowserTelemetryBackend } {
  const desktop = desktopTelemetryBackend();
  if (desktop !== null) return { backend: desktop };
  const page = browserTelemetryBackend({
    storage: guardedLocalStorage(),
    env: browserTelemetryEnv(),
    // A browser that cannot keep the choice or an install id could only ask again on every start and never send:
    // telemetry is off there, with no first-run dialog.
    featureEnabled: isTelemetryFeatureEnabled() && keepsWrites(browserStorage("localStorage")),
    surface: isNativeShell() ? "mobile" : "web",
    serviceVersion: detectAppVersion(),
    osType: detectOsType(),
  });
  return { backend: page, page };
}

const { backend, page: pageBackend } = chooseBackend();

export const telemetryConsentStore = new TelemetryConsentStore(backend);

const send: SendEvent = (eventName, attributes) => telemetryConsentStore.track(eventName, attributes);
const track: TrackEvent = (eventName, attributes) => void send(eventName, attributes);
const storage = guardedLocalStorage();
const daily = new DailyOnce(storage);
const reportError = (error: unknown): void => console.error(`telemetry: ${String(error)}`);

/** Usage analytics is on and no gate holds it: only then does anything count toward the day (usage-day.ts). */
export const usageAllowed = (): boolean =>
  // In a page, its client reads the choice every tab shares, at once and in both directions: another tab's opt-out holds
  // before this tab hears of it, and its re-consent counts before this tab's snapshot catches up.
  pageBackend === undefined
    ? telemetryConsentStore.snapshot.usageOn && telemetryConsentStore.snapshot.status.analyticsAllowed
    : pageBackend.client.status().analyticsAllowed;

export const usageDay = new UsageDay({ storage, allowed: usageAllowed });
export const onboardingClock = new OnboardingClock(storage);
export { send as sendTelemetry, track as trackTelemetry };

/** The app's connections as telemetry reads them: their state, every member's, and the saved settings. */
export type AppConnections = UsageConnections & { readonly settings: ConnectionSettings };

let appConnections: AppConnections | undefined;
/** The settings had no connection as this run began: the install had opened no session before it. */
let freshInstall: boolean | undefined;
/** The person pressed Retry since the connection observer last asked. */
let manualRetry = false;

const refreshConsent = (): void => {
  telemetryConsentStore.refresh().catch((error: unknown) => console.error(`telemetry status: ${String(error)}`));
};

export function startTelemetry(): void {
  refreshConsent();
  if (pageBackend !== undefined && typeof window === "object") followOtherTabs(window, refreshConsent);
}

export function useTelemetryConsent(): TelemetryConsentSnapshot {
  return useSyncExternalStore(telemetryConsentStore.subscribe, () => telemetryConsentStore.snapshot);
}

export function trackAppLaunch(
  kind: "cold" | "warm" | "background" = "cold",
  pairedHostsCount?: number,
  startState?: StartState,
): void {
  const paired = clampCount(pairedHostsCount);
  track("omo.doriterm_app_started", {
    "omo.channel": detectChannel(),
    "omo.launch_kind": kind,
    "omo.display_mode": displayModeOf({
      desktop: desktopBridge() !== null,
      native: isNativeShell(),
      installed: runsInstalled(),
    }),
    ...(paired === undefined ? {} : { "omo.paired_hosts_count": paired }),
    ...(startState === undefined ? {} : { "omo.start_state": startState }),
  });
}

/**
 * How this start found its storage, once the boot settled: a membership the boot restored is a connection too. Only a
 * browser or Home Screen app still without one reads the storage mark (main.tsx), so only there can a wipe be told from
 * a new device.
 */
function whenStartStateKnown(use: (state: StartState | undefined) => void): void {
  const known = (): void => {
    const configured = freshInstall === false || (appConnections?.state.phase ?? "unconfigured") !== "unconfigured";
    const { kind } = storageMarkStore.value;
    // A pairing Doriterm dropped itself is neither a new device nor a wiped storage: the state is left out.
    const readsMark = !isNativeShell() && desktopBridge() === null && kind !== "removed";
    use(startStateOf(configured, readsMark ? (kind === "cleared" ? "cleared" : "not_cleared") : undefined));
  };
  if (freshInstall === false || bootState.settled) return known();
  const stop = bootState.subscribe(() => {
    if (!bootState.settled) return;
    stop();
    known();
  });
}

/**
 * Counts this run of the app: its cold start and the day's activity now, a warm start and the day's activity again on
 * each return to the foreground (the day may have turned meanwhile), and the day's activity once consent is given.
 */
export function followAppUsage(
  counts: () => UsageCounts,
  page: PageSight | undefined = typeof document === "undefined" ? undefined : document,
): () => void {
  const active = (): void => void sendDailyActive(daily, send, counts()).catch(reportError);
  whenStartStateKnown((state) => trackAppLaunch("cold", counts().pairedHosts, state));
  active();
  const stopConsent = telemetryConsentStore.subscribe(active);
  const stopPage =
    page === undefined
      ? undefined
      : followForeground(page, () => {
          trackAppLaunch("warm", counts().pairedHosts);
          active();
        });
  return () => {
    stopConsent();
    stopPage?.();
  };
}

/** The day's counter a feature's use also adds to (`omo.doriterm_usage_day`). */
const COUNTED: Partial<Record<TelemetryFeature, UsageCounter>> = {
  terminal_open: "terminals_opened",
  terminal_split: "splits",
  keys_bar: "key_bar_presses",
};

export function trackFeatureUsed(feature: TelemetryFeature, entry?: FeatureEntry): void {
  const counter = COUNTED[feature];
  if (counter !== undefined) usageDay.add(counter);
  sendFeatureUsed(daily, send, feature, entry).catch(reportError);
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

/** `omo.is_first_pairing`: this device held no connection when it paired (a pairing is tracked before it is saved). */
export function trackPairingAttempted(method: string, outcome: string, errorCode: string, durationMs?: number): void {
  const duration = clampLatencyMs(durationMs);
  const settings = appConnections?.settings;
  track("omo.doriterm_pairing_attempted", {
    "omo.pairing_method": method,
    "omo.outcome": outcome,
    "omo.error_code": errorCode,
    ...(duration === undefined ? {} : { "omo.duration_ms": duration }),
    ...(settings === undefined ? {} : { "omo.is_first_pairing": !isConfigured(settings) }),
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

/** Forgets this install; its once-a-day marks and its usage counts go with it, since the new install has sent nothing. */
export async function forgetTelemetryData(): Promise<TelemetryForgetAnswer> {
  // The window's crash id is local only and goes even if the collector request fails (desktop main and host clear theirs).
  guardedLocalStorage().removeItem(CRASH_ID_KEY);
  const answer = await telemetryConsentStore.forget();
  daily.clear();
  usageDay.forget();
  onboardingClock.clear();
  return answer;
}

/** The person pressed Retry on a connection that has not opened: its next failure says so (`omo.manual_retry`). */
export function noteManualRetry(): void {
  manualRetry = true;
}

/**
 * Follows the app's connections: the session events, and the day's counts. Whether this install is new is read once,
 * here, before anything can save a connection.
 */
export function followConnections(connections: AppConnections): void {
  appConnections = connections;
  freshInstall = !isConfigured(connections.settings);
  observeConnectionTelemetry(connections, track, Date.now, {
    freshInstall,
    takeManualRetry: () => {
      const pressed = manualRetry;
      manualRetry = false;
      return pressed;
    },
    sessionOpened: () => usageDay.add("sessions"),
    consent: { allowed: usageAllowed, subscribe: telemetryConsentStore.subscribe },
    takeDialFallbacks,
  });
  followUsage({
    usage: usageDay,
    consent: { allowed: usageAllowed, subscribe: telemetryConsentStore.subscribe },
    send,
    connections,
    page: typeof document === "undefined" ? undefined : document,
    revoked: () => onboardingClock.clear(),
  });
}
