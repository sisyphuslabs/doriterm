import { followCrashReporting } from "./crash-loader.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { currentFeatureEntry, type FeatureEntry } from "./feature-entry.ts";
import type * as JourneyModule from "./journey-track.ts";
import type { AnsweredPrompt, AttentionAnswer, NotificationStep, OnboardingStep, ScanEnd } from "./journey.ts";
import type * as RuntimeModule from "./runtime.ts";
import type { TelemetryFeature } from "./usage-events.ts";

export type {
  AnsweredPrompt,
  AttentionAnswer,
  FeatureEntry,
  NotificationStep,
  OnboardingStep,
  ScanEnd,
  TelemetryFeature,
};

type Runtime = typeof RuntimeModule;
type Journey = typeof JourneyModule;

let loading: Promise<Runtime> | undefined;
let journeyLoading: Promise<Journey> | undefined;

const reportError = (error: unknown): void => console.error(`telemetry: ${String(error)}`);

/**
 * Telemetry's entry for code in the initial graph: the runtime, SDK, and closed schema load through import(), so they
 * stay out of the first paint's bundle (budget B10, perf/budgets.json).
 */
function withRuntime(use: (runtime: Runtime) => void): void {
  loading ??= import("./runtime.ts");
  loading.then(use).catch(reportError);
}

/** The journey events (first run, scans, notices, answers), loaded the same way. */
function withJourney(use: (journey: Journey) => void): void {
  journeyLoading ??= import("./journey-track.ts");
  journeyLoading.then(use).catch(reportError);
}

export function startTelemetry(connections: RuntimeModule.AppConnections): void {
  withRuntime((runtime) => {
    runtime.startTelemetry();
    runtime.followConnections(connections);
    runtime.followAppUsage(() => ({ pairedHosts: connections.settings.members.length }));
  });
}

/** Whether usage could be counted when the work under way now was asked for; undefined outside such work. */
let asked: Promise<boolean> | undefined;

/**
 * Taken when the person asks for something that is answered later: what the returned function runs counts only if usage
 * could be counted at the asking. So what was asked for while it was off is not counted once it is on again (#5425).
 */
export function countAsAsked(): <T>(run: () => T) => T {
  loading ??= import("./runtime.ts");
  const allowed = loading.then((runtime) => runtime.usageAllowed());
  return (run) => {
    const outer = asked;
    asked = allowed;
    try {
      return run();
    } finally {
      asked = outer;
    }
  };
}

/**
 * A feature put to use: counted at most once per feature per install per UTC day (usage-events.ts). Its entry is the
 * one given, else the way in of the action running now (feature-entry.ts).
 */
export function trackFeatureUsed(
  feature: TelemetryFeature,
  entry: FeatureEntry | undefined = currentFeatureEntry(),
): void {
  const allowed = asked ?? Promise.resolve(true);
  withRuntime((runtime) => {
    allowed.then((counted) => (counted ? runtime.trackFeatureUsed(feature, entry) : undefined)).catch(reportError);
  });
}

/** Crash reporting follows the consent store; Sentry's chunk loads only once crash reports are allowed (crash-loader.ts). */
export function startCrashReporting(): void {
  withRuntime((runtime) => {
    followCrashReporting(runtime.telemetryConsentStore, async () => {
      const reporting = await import("./crash-reporting.ts");
      reporting.startCrashReporting({
        store: runtime.telemetryConsentStore,
        env: runtime.browserTelemetryEnv(),
        storage: guardedLocalStorage(),
        build: reporting.webSentryBuild(import.meta.env, reporting.crashSurface(), location.hostname),
        target: window,
      });
    });
  });
}

export function trackPairingAttempted(method: string, outcome: string, errorCode: string, durationMs?: number): void {
  withRuntime((runtime) => runtime.trackPairingAttempted(method, outcome, errorCode, durationMs));
}

export function trackPairingFailed(method: string, closeCode: number | undefined, durationMs: number): void {
  withRuntime((runtime) => runtime.trackPairingFailed(method, closeCode, durationMs));
}

export function trackMeshJoin(outcome: string): void {
  withRuntime((runtime) => runtime.trackMeshAction("join", outcome));
}

export function trackMeshJoinFailed(closeCode: number | undefined): void {
  withRuntime((runtime) => runtime.trackMeshJoinFailed(closeCode));
}

/** The person pressed Retry on a connection that has not opened. */
export function trackManualRetry(): void {
  withRuntime((runtime) => runtime.noteManualRetry());
}

export function trackOnboardingStep(step: OnboardingStep): void {
  withJourney((journey) => journey.trackOnboardingStep(step));
}

/** "Use this computer": `failureCode` is the shell's failure code, null once the host started. */
export function trackHostStart(failureCode: string | null, durationMs: number, attempt: number): void {
  withJourney((journey) => journey.trackHostStart(failureCode, durationMs, attempt));
}

export function trackScanResult(end: ScanEnd, durationMs: number): void {
  withJourney((journey) => journey.trackScanResult(end, durationMs));
}

export function trackAttentionAnswered(answer: AttentionAnswer): void {
  withJourney((journey) => journey.trackAttentionAnswered(answer));
}

export function trackPromptAnswered(answered: AnsweredPrompt): void {
  withJourney((journey) => journey.trackPromptAnswered(answered));
}

export function trackNotificationStep(step: NotificationStep): void {
  withJourney((journey) => journey.trackNotificationStep(step));
}

/** A session carried on over a new socket instead of opened anew. */
export function trackSessionResumed(path: "relay" | "direct" | "loopback"): void {
  withJourney((journey) => journey.trackSessionResumed(path));
}

/** A page finished loading in a browser pane: a count for the day, never its address. */
export function trackBrowserLoad(): void {
  withJourney((journey) => journey.trackBrowserLoad());
}

/** How many agent terminals the agents list shows now: the day keeps the most. */
export function trackAgentTerminals(count: number): void {
  withJourney((journey) => journey.trackAgentTerminals(count));
}
