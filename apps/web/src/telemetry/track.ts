import { followCrashReporting } from "./crash-loader.ts";
import type * as RuntimeModule from "./runtime.ts";
import type { TelemetryFeature } from "./usage-events.ts";

export type { TelemetryFeature };

type Runtime = typeof RuntimeModule;

/** The app's connections as telemetry reads them: their state, and the saved roster of machines it reaches. */
type AppConnections = Parameters<Runtime["observeConnectionTelemetry"]>[0] & {
  readonly settings: { readonly members: readonly unknown[] };
};

let loading: Promise<Runtime> | undefined;

/**
 * Telemetry's entry for code in the initial graph: the runtime, SDK, and closed schema load through import(), so they
 * stay out of the first paint's bundle (budget B10, perf/budgets.json).
 */
function withRuntime(use: (runtime: Runtime) => void): void {
  loading ??= import("./runtime.ts");
  loading.then(use).catch((error: unknown) => console.error(`telemetry: ${String(error)}`));
}

export function startTelemetry(connections: AppConnections): void {
  withRuntime((runtime) => {
    runtime.startTelemetry();
    runtime.observeConnectionTelemetry(connections);
    runtime.followAppUsage(() => ({ pairedHosts: connections.settings.members.length }));
  });
}

/** A feature put to use: counted at most once per feature per install per UTC day (usage-events.ts). */
export function trackFeatureUsed(feature: TelemetryFeature): void {
  withRuntime((runtime) => runtime.trackFeatureUsed(feature));
}

/** Crash reporting follows the consent store; Sentry's chunk loads only once crash reports are allowed (crash-loader.ts). */
export function startCrashReporting(): void {
  withRuntime((runtime) => {
    followCrashReporting(runtime.telemetryConsentStore, async () => {
      const reporting = await import("./crash-reporting.ts");
      reporting.startCrashReporting({
        store: runtime.telemetryConsentStore,
        env: runtime.browserTelemetryEnv(),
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
