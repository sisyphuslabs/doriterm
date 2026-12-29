import { evaluateTelemetryGate, isFeatureEnabled, resolveOtlpEndpoint, resolveTrafficClass } from "./env.ts";
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  defaultSleep,
  type HttpFetch,
  postOtlpLogs,
  registerInstallKey,
} from "./http-transport.ts";
import { executeForget, type ForgetOptions } from "./forget.ts";
export type { ForgetOptions } from "./forget.ts";
export { MemoryInstallIdStore, MemoryTelemetryQueue } from "./memory-stores.ts";
import { encodeOtlpLogsJson } from "./otlp-json.ts";
import { buildOtlpResource, randomHex } from "./resource-builder.ts";
import { DORITERM_PRODUCT, validateEvent, validateResource } from "@doriface/telemetry-schema";
import {
  type ClientForgetResult,
  type FlushResult,
  isCrashIdConsent,
  type InstallIdStore,
  type PreferencesStore,
  type TelemetryAttributes,
  type TelemetryEnv,
  type TelemetryHostArch,
  type TelemetryOsType,
  type TelemetryPreferences,
  type TelemetryQueue,
  type TelemetrySdkLanguage,
  type TelemetryStatus,
  type TelemetrySurface,
  type TrackResult,
} from "./types.ts";

const DEFAULT_BATCH_SIZE = 50;

export interface TelemetryClientOptions {
  readonly surface: TelemetrySurface;
  readonly serviceVersion: string;
  readonly osType: TelemetryOsType;
  readonly osVersion?: string | undefined;
  readonly hostArch: TelemetryHostArch;
  readonly sdkLanguage?: TelemetrySdkLanguage | undefined;
  readonly instanceId?: string | undefined;
  readonly env: TelemetryEnv;
  readonly installIdStore: InstallIdStore;
  /** The random id crash reports carry; `forget` deletes it even when the collector request fails. */
  readonly crashIdStore?: InstallIdStore | undefined;
  readonly queue: TelemetryQueue;
  /** In a browser, a flush commits its queue edits under the same short lock as other tabs' writes, never over HTTP. */
  readonly withQueueWrite?: <T>(write: () => T) => Promise<T>;
  readonly preferencesStore: PreferencesStore;
  readonly hashInstallId: (installId: string) => string | Promise<string>;
  readonly endpoint?: string | undefined;
  readonly featureEnabled?: boolean | undefined;
  readonly ingestKey?: string | undefined;
  readonly batchSize?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetch?: HttpFetch | undefined;
  readonly sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
  readonly random?: (() => number) | undefined;
  readonly now?: (() => number) | undefined;
}

export class TelemetryClient {
  readonly #options: TelemetryClientOptions;
  readonly #instanceId: string;
  readonly #sdkLanguage: TelemetrySdkLanguage;
  readonly #fetch: HttpFetch;
  readonly #sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly #random: () => number;
  readonly #now: () => number;
  #cachedKey: { readonly installHash: string; readonly key: string } | undefined;
  #flushing: Promise<FlushResult> | undefined;
  #flushAgain = false;

  constructor(options: TelemetryClientOptions) {
    this.#options = options;
    this.#instanceId = options.instanceId ?? randomHex(16);
    this.#sdkLanguage =
      options.sdkLanguage ?? (options.surface === "web" || options.surface === "mobile" ? "webjs" : "nodejs");
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#sleep = options.sleep ?? defaultSleep;
    this.#random = options.random ?? (() => Math.random());
    this.#now = options.now ?? (() => Date.now());
  }

  endpoint(): string {
    return resolveOtlpEndpoint(this.#options.env, this.#options.endpoint);
  }

  status(): TelemetryStatus {
    const preferences = this.#options.preferencesStore.read();
    const featureEnabled = isFeatureEnabled(this.#options.env, this.#options.featureEnabled);
    const gate = evaluateTelemetryGate({ env: this.#options.env, preferences, featureEnabled });
    return {
      featureEnabled,
      analyticsAllowed: gate.analyticsAllowed,
      sentryAllowed: gate.sentryAllowed,
      gateReason: gate.reason,
      consent: preferences.consent,
      analyticsEnabled: preferences.analyticsEnabled,
      crashReportingEnabled: preferences.crashReportingEnabled,
      ...(preferences.crashId === undefined ? {} : { crashId: preferences.crashId }),
      ciOrTest: gate.ciOrTest,
      envDisabled: gate.envDisabled,
      sentryEnvDisabled: gate.sentryEnvDisabled,
      queuedCount: this.#options.queue.size(),
      hasInstallId: this.#options.installIdStore.read() !== undefined,
      endpoint: this.endpoint(),
    };
  }

  updatePreferences(next: TelemetryPreferences): TelemetryStatus {
    const { crashId, ...preferences } = next;
    // Turning crash reports off clears the answer: a later yes is a new one. An unknown value reads as absent.
    const kept = next.crashReportingEnabled && isCrashIdConsent(crashId) ? crashId : undefined;
    const stamped: TelemetryPreferences = {
      ...preferences,
      ...(kept === undefined ? {} : { crashId: kept }),
      updatedAt: next.updatedAt ?? new Date(this.#now()).toISOString(),
    };
    this.#options.preferencesStore.write(stamped);
    if (stamped.consent === "declined" || !stamped.analyticsEnabled) {
      this.#options.queue.purge();
      this.#cachedKey = undefined;
    }
    return this.status();
  }

  syncPreferences(): TelemetryStatus {
    const gate = this.#currentGate();
    if (gate.reason === "opted_out" || gate.reason === "env_disabled") {
      this.#options.queue.purge();
      this.#cachedKey = undefined;
    }
    return this.status();
  }

  track(eventName: string, attributes: TelemetryAttributes = {}): TrackResult {
    const gate = this.#currentGate();
    if (!gate.analyticsAllowed) return { kind: "dropped", reason: gate.reason };

    const uid =
      typeof attributes["log.record.uid"] === "string"
        ? attributes["log.record.uid"]
        : crypto.randomUUID().toLowerCase();
    const traffic =
      typeof attributes["omo.traffic"] === "string"
        ? attributes["omo.traffic"]
        : resolveTrafficClass(this.#options.env);
    const fullAttributes: TelemetryAttributes = { ...attributes, "log.record.uid": uid, "omo.traffic": traffic };
    const verdict = validateEvent(eventName, fullAttributes);
    if (!verdict.ok) return { kind: "invalid", error: verdict.errors.join("; ") };

    // Only create an install_id AFTER consent + feature flag + schema validation have all passed.
    this.#options.installIdStore.readOrCreate();
    this.#options.queue.enqueue({ id: uid, timeMs: this.#now(), eventName, attributes: fullAttributes });
    return { kind: "queued", id: uid };
  }

  /**
   * Sends the next batch. A flush asked for while one is in flight joins it, since two flushes reading the same queued
   * batch would send each record twice; that batch was read before the request, so one more flush runs after it.
   */
  flush(signal?: AbortSignal): Promise<FlushResult> {
    if (this.#flushing !== undefined) {
      this.#flushAgain = true;
      return this.#flushing;
    }
    this.#flushing = this.#flushOnce(signal).finally(() => {
      this.#flushing = undefined;
      if (!this.#flushAgain) return;
      this.#flushAgain = false;
      void this.flush(signal);
    });
    return this.#flushing;
  }

  async #flushOnce(signal?: AbortSignal): Promise<FlushResult> {
    const gate = this.#currentGate();
    if (!gate.analyticsAllowed) {
      const purged =
        gate.reason === "opted_out" || gate.reason === "env_disabled" ? await this.#purgeUnlessAllowed() : 0;
      return { kind: "disabled", reason: gate.reason, purged };
    }

    const batch = this.#options.queue.peekBatch(this.#options.batchSize ?? DEFAULT_BATCH_SIZE);
    if (batch.length === 0) return { kind: "empty" };

    const installHash = await this.#options.hashInstallId(this.#options.installIdStore.readOrCreate());
    const resource = buildOtlpResource({
      serviceVersion: this.#options.serviceVersion,
      instanceId: this.#instanceId,
      installHash,
      ci: gate.ciOrTest,
      surface: this.#options.surface,
      osType: this.#options.osType,
      osVersion: this.#options.osVersion,
      hostArch: this.#options.hostArch,
      sdkLanguage: this.#sdkLanguage,
    });
    if (!validateResource(resource).ok) {
      await this.#removeBatch(batch);
      return { kind: "deferred", remaining: this.#options.queue.size() };
    }

    const key = await this.#resolveIngestKey(installHash, signal);
    if (key === undefined) return { kind: "deferred", remaining: this.#options.queue.size() };

    const body = encodeOtlpLogsJson({
      resource,
      scope: { name: DORITERM_PRODUCT, version: this.#options.serviceVersion },
      records: batch,
    });

    const outcome = await postOtlpLogs({
      endpoint: this.endpoint(),
      ingestKey: key,
      body,
      fetch: this.#fetch,
      sleep: this.#sleep,
      random: this.#random,
      now: this.#now,
      timeoutMs: this.#options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS,
      signal,
      beforeAttempt: () => (this.#currentGate().analyticsAllowed ? "send" : "withdrawn"),
    });

    switch (outcome.kind) {
      case "accepted":
        await this.#removeBatch(batch);
        return { kind: "flushed", sent: batch.length, remaining: this.#options.queue.size() };
      case "rejected":
        if (outcome.status === 401) this.#cachedKey = undefined;
        else await this.#removeBatch(batch);
        return { kind: "deferred", remaining: this.#options.queue.size() };
      case "withdrawn":
        return { kind: "withdrawn", purged: await this.#purgeUnlessAllowed() };
      case "retry_later":
      case "aborted":
        return { kind: "deferred", remaining: this.#options.queue.size() };
    }
  }

  async forget(options: ForgetOptions = {}): Promise<ClientForgetResult> {
    return executeForget(
      {
        endpoint: this.endpoint(),
        installIdStore: this.#options.installIdStore,
        ...(this.#options.crashIdStore === undefined ? {} : { crashIdStore: this.#options.crashIdStore }),
        preferencesStore: this.#options.preferencesStore,
        purgeQueue: () => this.#purgeQueue(),
        fetch: this.#fetch,
        timeoutMs: this.#options.timeoutMs,
        now: this.#now,
      },
      options,
    );
  }

  #currentGate() {
    return evaluateTelemetryGate({
      env: this.#options.env,
      preferences: this.#options.preferencesStore.read(),
      featureEnabled: isFeatureEnabled(this.#options.env, this.#options.featureEnabled),
    });
  }

  #queueWrite<T>(write: () => T): T | Promise<T> {
    return this.#options.withQueueWrite === undefined ? write() : this.#options.withQueueWrite(write);
  }

  #removeBatch(batch: readonly { readonly id: string }[]): void | Promise<void> {
    return this.#queueWrite(() => this.#options.queue.remove(batch.map((record) => record.id)));
  }

  #purgeUnlessAllowed(): number | Promise<number> {
    return this.#queueWrite(() => {
      // Consent can change while the browser waits for the other tab's write. Leave the new choice's records alone.
      return this.#currentGate().analyticsAllowed ? 0 : this.#purgeQueue();
    });
  }

  #purgeQueue(): number {
    const count = this.#options.queue.size();
    this.#options.queue.purge();
    this.#cachedKey = undefined;
    return count;
  }

  async #resolveIngestKey(installHash: string, signal?: AbortSignal): Promise<string | undefined> {
    if (this.#options.ingestKey !== undefined && this.#options.ingestKey !== "") return this.#options.ingestKey;
    if (this.#cachedKey?.installHash === installHash) return this.#cachedKey.key;
    const registered = await registerInstallKey({
      endpoint: this.endpoint(),
      product: DORITERM_PRODUCT,
      installHash,
      fetch: this.#fetch,
      timeoutMs: this.#options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS,
      signal,
    });
    if (registered.kind !== "ok") return undefined;
    this.#cachedKey = { installHash, key: registered.key };
    return registered.key;
  }
}
