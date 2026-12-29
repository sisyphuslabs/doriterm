import {
  type ClientForgetResult,
  type CrashIdConsent,
  type FlushResult,
  type ForgetOptions,
  type HttpFetch,
  isCiOrTestEnv,
  type TelemetryAttributes,
  type TelemetryClient,
  type TelemetryEnv,
  type TelemetryPreferences,
  type TelemetryStatus,
  type TrackResult,
} from "@doriface/telemetry";
import {
  createNodeTelemetryClient,
  type DiskTelemetryQueue,
  CRASH_ID_FILENAME,
  FileInstallIdStore,
  type FilePreferencesStore,
  TELEMETRY_SUBDIR,
} from "@doriface/telemetry/node";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { HOST_VERSION } from "../host-types.ts";
import { DAILY_ACTIVE_FILE } from "./daily-active.ts";
import { USAGE_COUNTS_FILE, USAGE_SENT_FILE } from "./usage-counts.ts";
import { defaultStateDir } from "../state/files.ts";

export const TELEMETRY_NOTICE_URL = "https://doriterm.com/telemetry/";
export const PRIVACY_POLICY_URL = "https://doriterm.com/privacy/";

export interface HostTelemetryOptions {
  readonly stateDir: string;
  readonly env?: TelemetryEnv | undefined;
  readonly endpoint?: string | undefined;
  readonly featureEnabled?: boolean | undefined;
  readonly ingestKey?: string | undefined;
  readonly fetch?: HttpFetch | undefined;
  readonly sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
  readonly random?: (() => number) | undefined;
  readonly now?: (() => number) | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface HostTelemetryUpdate {
  readonly consent?: TelemetryPreferences["consent"] | undefined;
  readonly analyticsEnabled?: boolean | undefined;
  readonly crashReportingEnabled?: boolean | undefined;
  readonly crashId?: CrashIdConsent | undefined;
}

/**
 * Host daemon telemetry facade: owns the persisted preferences, bounded offline spool, and `/v1/forget` lifecycle
 * under `<stateDir>/telemetry/`. Strictly independent of relay keys (`host.json`) and relay HLL counts.
 */
export class HostTelemetrySurface {
  readonly #client: TelemetryClient;
  readonly #installIdStore: FileInstallIdStore;
  /** The host's random id for crash reports, apart from the install id its usage analytics hash. */
  readonly crashIds: FileInstallIdStore;
  readonly #queue: DiskTelemetryQueue;
  readonly #preferencesStore: FilePreferencesStore;
  readonly #env: TelemetryEnv;
  readonly #stateDir: string;
  readonly #listeners = new Set<(status: TelemetryStatus) => void>();
  readonly #forgotten = new Set<() => void>();

  constructor(options: HostTelemetryOptions) {
    this.#env = options.env ?? process.env;
    this.#stateDir = options.stateDir;
    this.crashIds = new FileInstallIdStore(options.stateDir, CRASH_ID_FILENAME);
    const bundle = createNodeTelemetryClient({
      stateDir: options.stateDir,
      surface: "host",
      serviceVersion: HOST_VERSION,
      env: this.#env,
      endpoint: options.endpoint,
      featureEnabled: options.featureEnabled,
      ingestKey: options.ingestKey,
      crashIdStore: this.crashIds,
      fetch: options.fetch,
      sleep: options.sleep,
      random: options.random,
      now: options.now,
      timeoutMs: options.timeoutMs,
    });
    this.#client = bundle.client;
    this.#installIdStore = bundle.installIdStore;
    this.#queue = bundle.queue;
    this.#preferencesStore = bundle.preferencesStore;
  }

  status(): TelemetryStatus {
    return this.#client.status();
  }

  preferences(): TelemetryPreferences {
    return this.#preferencesStore.read();
  }

  /** When the preferences were last written, in ms; undefined when they never were (or name no valid time). */
  preferencesChangedAt(): number | undefined {
    const at = Date.parse(this.#preferencesStore.read().updatedAt ?? "");
    return Number.isNaN(at) ? undefined : at;
  }

  setPreferences(update: HostTelemetryUpdate): TelemetryStatus {
    const current = this.#preferencesStore.read();
    const crashId = update.crashId ?? current.crashId;
    const next: TelemetryPreferences = {
      consent: update.consent ?? current.consent,
      analyticsEnabled: update.analyticsEnabled ?? current.analyticsEnabled,
      crashReportingEnabled: update.crashReportingEnabled ?? current.crashReportingEnabled,
      ...(crashId === undefined ? {} : { crashId }),
    };
    return this.#publish(this.#client.updatePreferences(next));
  }

  /** Re-reads persisted preferences (after a CLI or sibling process edit) and purges queued events if opted out. */
  reload(): TelemetryStatus {
    return this.#publish(this.#client.syncPreferences());
  }

  /** Calls `listener` with the status after every preferences change made through this surface or reloaded from disk. */
  onStatus(listener: (status: TelemetryStatus) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #publish(status: TelemetryStatus): TelemetryStatus {
    // Here too, since `doriface-host telemetry disable` runs without a crash reporter.
    if (!status.sentryAllowed) this.crashIds.remove();
    for (const listener of this.#listeners) listener(status);
    return status;
  }

  track(eventName: string, attributes?: TelemetryAttributes): TrackResult {
    return this.#client.track(eventName, attributes);
  }

  flush(signal?: AbortSignal): Promise<FlushResult> {
    return this.#client.flush(signal);
  }

  /**
   * Forgets the install; once its local id is gone, the daily events' last days and the day's usage counts go with it,
   * and each {@link onForget} listener drops what it counted in memory.
   */
  async forget(options?: ForgetOptions): Promise<ClientForgetResult> {
    const result = await this.#client.forget(options);
    if (result.kind !== "forgotten") return result;
    for (const file of [DAILY_ACTIVE_FILE, USAGE_COUNTS_FILE, USAGE_SENT_FILE]) {
      rmSync(join(this.#stateDir, TELEMETRY_SUBDIR, file), { force: true });
    }
    for (const listener of this.#forgotten) listener();
    return result;
  }

  /** Calls `listener` after every forget this surface made. */
  onForget(listener: () => void): () => void {
    this.#forgotten.add(listener);
    return () => this.#forgotten.delete(listener);
  }

  hasInstallId(): boolean {
    return this.#installIdStore.read() !== undefined;
  }

  queuedCount(): number {
    return this.#queue.size();
  }

  /**
   * Returns a concise one-time notice for headless standalone `doriface-host` startups, then records that it was shown.
   * Suppressed for bundled Desktop hosts (`DORITERM_BUNDLED_HOST=1`) and CI/test runs.
   */
  consumeHeadlessNotice(): string | undefined {
    if (this.#env["DORITERM_BUNDLED_HOST"] === "1") return undefined;
    if (isCiOrTestEnv(this.#env)) return undefined;
    if (this.#preferencesStore.headlessNoticeShown()) return undefined;
    this.#preferencesStore.markHeadlessNoticeShown();
    return (
      `Doriterm telemetry: optional usage analytics are off, and nothing is sent until you run \`${this.#enableCommand()}\`. ` +
      "Set DORITERM_DISABLE_TELEMETRY=1 or DO_NOT_TRACK=1, or run `doriface-host telemetry disable|forget`. " +
      `Details: ${TELEMETRY_NOTICE_URL} (${PRIVACY_POLICY_URL})`
    );
  }

  /**
   * Returns a concise one-time notice for a standalone headless host whose crash reports are on and that never answered
   * the crash id question, then records that it was shown. Bundled, CI and test runs get nothing.
   */
  consumeCrashIdNotice(): string | undefined {
    if (this.#env["DORITERM_BUNDLED_HOST"] === "1") return undefined;
    if (isCiOrTestEnv(this.#env)) return undefined;
    const status = this.status();
    if (!status.featureEnabled || !status.sentryAllowed || status.crashId !== undefined) return undefined;
    if (this.#preferencesStore.crashIdNoticeShown()) return undefined;
    this.#preferencesStore.markCrashIdNoticeShown();
    return (
      "Doriterm crash reports can carry a random id made for them only. " +
      `Run \`${this.#crashIdCommand()}\` to allow it.`
    );
  }

  /** The command that turns this host's analytics on: its state dir is named when it is not the default one. */
  #enableCommand(): string {
    return this.#telemetryCommand("enable");
  }

  #crashIdCommand(): string {
    return this.#telemetryCommand("enable --crash-id");
  }

  #telemetryCommand(args: string): string {
    const command = `doriface-host telemetry ${args}`;
    return this.#stateDir === defaultStateDir(this.#env) ? command : `${command} --state-dir ${this.#stateDir}`;
  }
}
