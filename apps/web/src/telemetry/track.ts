import type * as RuntimeModule from "./runtime.ts";

type Runtime = typeof RuntimeModule;

let loading: Promise<Runtime> | undefined;

/**
 * Telemetry's entry for code in the initial graph: the runtime, SDK, and closed schema load through import(), so they
 * stay out of the first paint's bundle (budget B10, perf/budgets.json).
 */
function withRuntime(use: (runtime: Runtime) => void): void {
  loading ??= import("./runtime.ts");
  loading.then(use).catch((error: unknown) => console.error(`telemetry: ${String(error)}`));
}

export function startTelemetry(connections: Parameters<Runtime["observeConnectionTelemetry"]>[0]): void {
  withRuntime((runtime) => {
    runtime.startTelemetry();
    runtime.observeConnectionTelemetry(connections);
    runtime.trackAppLaunch("cold");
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
