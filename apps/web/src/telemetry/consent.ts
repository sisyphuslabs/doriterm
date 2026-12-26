import {
  type ClientForgetResult,
  type CrashIdConsent,
  DEFAULT_TELEMETRY_PREFERENCES,
  type TelemetryAttributes,
  type TelemetryPreferences,
  type TelemetryStatus,
} from "@doriface/telemetry";

export type HostSyncStatus =
  | { readonly state: "idle" }
  | { readonly state: "synced" }
  | { readonly state: "unavailable"; readonly reason: string };

export interface TelemetryForgetAnswer {
  readonly result: ClientForgetResult;
  readonly hostForgotten: boolean;
}

/** One SDK client behind this surface: in the page on Web/Mobile, in the main process on Desktop. */
export interface TelemetryBackend {
  readonly desktop: boolean;
  readonly initial: TelemetryStatus;
  status(): Promise<TelemetryStatus>;
  setPreferences(
    preferences: TelemetryPreferences,
  ): Promise<{ readonly status: TelemetryStatus; readonly hostSync?: HostSyncStatus }>;
  forget(): Promise<TelemetryForgetAnswer>;
  /** Settles true once the client queued the event; false when consent, a gate or the schema kept it out. */
  track(eventName: string, attributes: TelemetryAttributes): Promise<boolean>;
}

/** What a surface shows before it has read its client: collection off, no first-run prompt. */
export const DISABLED_TELEMETRY_STATUS: TelemetryStatus = {
  ...DEFAULT_TELEMETRY_PREFERENCES,
  featureEnabled: false,
  analyticsAllowed: false,
  sentryAllowed: false,
  gateReason: "feature_disabled",
  ciOrTest: false,
  envDisabled: false,
  sentryEnvDisabled: false,
  queuedCount: 0,
  hasInstallId: false,
  endpoint: "",
};

export interface TelemetryConsentSnapshot {
  readonly status: TelemetryStatus;
  readonly hostSync: HostSyncStatus;
  readonly usageOn: boolean;
  readonly crashOn: boolean;
  readonly showFirstRunConsent: boolean;
  /** Asked once when crash reports are on and allowed and the crash id was never answered. */
  readonly showCrashIdQuestion: boolean;
}

function snapshotOf(status: TelemetryStatus, hostSync: HostSyncStatus): TelemetryConsentSnapshot {
  const accepted = status.consent === "accepted";
  const showFirstRunConsent =
    status.featureEnabled && status.consent === "unset" && !(status.envDisabled && status.sentryEnvDisabled);
  return {
    status,
    hostSync,
    usageOn: accepted && status.analyticsEnabled && !status.envDisabled,
    crashOn: accepted && status.crashReportingEnabled && !status.sentryEnvDisabled,
    showFirstRunConsent,
    showCrashIdQuestion:
      status.featureEnabled && !showFirstRunConsent && status.sentryAllowed && status.crashId === undefined,
  };
}

/** Reactive consent state for the UI; every change goes through the surface's one SDK client. */
export class TelemetryConsentStore {
  readonly #backend: TelemetryBackend;
  readonly #listeners = new Set<() => void>();
  #snapshot: TelemetryConsentSnapshot;

  constructor(backend: TelemetryBackend) {
    this.#backend = backend;
    this.#snapshot = snapshotOf(backend.initial, { state: "idle" });
  }

  get snapshot(): TelemetryConsentSnapshot {
    return this.#snapshot;
  }

  get desktop(): boolean {
    return this.#backend.desktop;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  async refresh(): Promise<void> {
    this.#publish(await this.#backend.status(), this.#snapshot.hostSync);
  }

  async choose(choice: { readonly usageAnalytics: boolean; readonly crashReporting: boolean }): Promise<void> {
    // The first-run dialog's acceptance of crash reports is a yes to the crash id; a no leaves it never asked.
    await this.#write({
      usageAnalytics: choice.usageAnalytics,
      crashReporting: choice.crashReporting,
      crashId: choice.crashReporting ? "agreed" : undefined,
    });
  }

  setUsageAnalytics(on: boolean): Promise<void> {
    const { status } = this.#snapshot;
    return this.#write({
      usageAnalytics: on,
      crashReporting: status.crashReportingEnabled,
      crashId: status.crashId,
    });
  }

  setCrashReporting(on: boolean): Promise<void> {
    const { status } = this.#snapshot;
    return this.#write({
      usageAnalytics: status.analyticsEnabled,
      crashReporting: on,
      crashId: on ? "agreed" : undefined,
    });
  }

  /** The one-time crash id question's answer; it changes neither switch. */
  setCrashId(crashId: CrashIdConsent): Promise<void> {
    const { status } = this.#snapshot;
    return this.#write({
      usageAnalytics: status.analyticsEnabled,
      crashReporting: status.crashReportingEnabled,
      crashId,
    });
  }

  declineAll(): Promise<void> {
    return this.#write({ usageAnalytics: false, crashReporting: false, crashId: undefined });
  }

  async #write(choice: {
    readonly usageAnalytics: boolean;
    readonly crashReporting: boolean;
    readonly crashId: CrashIdConsent | undefined;
  }): Promise<void> {
    const answer = await this.#backend.setPreferences({
      consent: choice.usageAnalytics || choice.crashReporting ? "accepted" : "declined",
      analyticsEnabled: choice.usageAnalytics,
      crashReportingEnabled: choice.crashReporting,
      ...(choice.crashId === undefined ? {} : { crashId: choice.crashId }),
      updatedAt: new Date().toISOString(),
    });
    this.#publish(answer.status, answer.hostSync ?? this.#snapshot.hostSync);
  }

  async forget(): Promise<TelemetryForgetAnswer> {
    const answer = await this.#backend.forget();
    await this.refresh();
    return answer;
  }

  track(eventName: string, attributes: TelemetryAttributes): Promise<boolean> {
    return this.#backend.track(eventName, attributes);
  }

  #publish(status: TelemetryStatus, hostSync: HostSyncStatus): void {
    this.#snapshot = snapshotOf(status, hostSync);
    for (const listener of this.#listeners) listener();
  }
}
