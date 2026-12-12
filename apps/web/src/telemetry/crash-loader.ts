import type { TelemetryStatus } from "@doriface/telemetry";

export interface FollowedStore {
  readonly snapshot: { readonly status: TelemetryStatus };
  subscribe(listener: () => void): () => unknown;
}

/**
 * Calls `start` once, the first time the consent store allows crash reports; until then nothing of Sentry is loaded.
 * `start` (a dynamic import of crash-reporting.ts in main.tsx) then follows the store itself, opt-out included.
 */
export function followCrashReporting(store: FollowedStore, start: () => Promise<unknown>): void {
  let started = false;
  const check = (): void => {
    const { status } = store.snapshot;
    if (started || !status.featureEnabled || !status.sentryAllowed) return;
    started = true;
    unsubscribe();
    start().catch((error: unknown) => console.error(`crash reporting: ${String(error)}`));
  };
  const unsubscribe = store.subscribe(check);
  check();
}
