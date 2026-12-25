import { type HttpFetch, TelemetryClient, type TelemetryEnv, type TelemetryOsType } from "@doriface/telemetry";
import type { StorageLike } from "../storage/guarded.ts";
import {
  CRASH_ID_KEY,
  sha256Hex,
  StorageInstallIdStore,
  StoragePreferencesStore,
  StorageTelemetryQueue,
  TELEMETRY_PREFERENCES_KEY,
  TELEMETRY_QUEUE_KEY,
} from "./browser-stores.ts";
import type { TelemetryBackend } from "./consent.ts";
import { originLock } from "./daily-once.ts";

const FLUSH_DELAY_MS = 2_000;
const withQueueWrite = <T>(write: () => T): Promise<T> => originLock(TELEMETRY_QUEUE_KEY, async () => write());

export interface BrowserTelemetryOptions {
  readonly storage: StorageLike;
  readonly env: TelemetryEnv;
  readonly featureEnabled: boolean;
  readonly surface: "web" | "mobile";
  readonly serviceVersion: string;
  readonly osType: TelemetryOsType;
  readonly fetch?: HttpFetch | undefined;
  readonly flushDelayMs?: number | undefined;
}

export interface BrowserTelemetryBackend extends TelemetryBackend {
  readonly client: TelemetryClient;
}

/** The shared SDK client in the page, its install_id, queue, and preferences kept in localStorage. */
export function browserTelemetryBackend(options: BrowserTelemetryOptions): BrowserTelemetryBackend {
  const preferencesStore = new StoragePreferencesStore(options.storage);
  const client = new TelemetryClient({
    surface: options.surface,
    serviceVersion: options.serviceVersion,
    osType: options.osType,
    hostArch: "other",
    sdkLanguage: "webjs",
    env: options.env,
    featureEnabled: options.featureEnabled,
    installIdStore: new StorageInstallIdStore(options.storage),
    crashIdStore: new StorageInstallIdStore(options.storage, CRASH_ID_KEY),
    queue: new StorageTelemetryQueue(options.storage),
    preferencesStore,
    withQueueWrite,
    hashInstallId: sha256Hex,
    fetch: options.fetch,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    client,
    desktop: false,
    initial: client.status(),
    status: async () => client.status(),
    setPreferences: (preferences) => withQueueWrite(() => ({ status: client.updatePreferences(preferences) })),
    forget: async () => {
      // forget purges synchronously before its first await; release the queue for the network part.
      const { pending } = await withQueueWrite(() => ({ pending: client.forget() }));
      return { result: await pending, hostForgotten: false };
    },
    async track(eventName, attributes) {
      const grant = preferencesStore.usageGrant();
      if (grant === undefined) return false;
      const queued = await withQueueWrite(
        () => preferencesStore.usageGrant() === grant && client.track(eventName, attributes).kind === "queued",
      );
      if (!queued) return false;
      timer ??= setTimeout(() => {
        timer = undefined;
        void client.flush();
      }, options.flushDelayMs ?? FLUSH_DELAY_MS);
      return true;
    },
  };
}

/**
 * Another tab of this origin changed the telemetry choice: `refresh` re-reads it, so this tab stops counting and
 * deletes its day's counts as the tab that opted out did. Answers how to stop listening.
 */
export function followOtherTabs(target: Pick<Window, "addEventListener" | "removeEventListener">, refresh: () => void) {
  const changed = (event: StorageEvent): void => {
    if (event.key === null || event.key === TELEMETRY_PREFERENCES_KEY) refresh();
  };
  target.addEventListener("storage", changed);
  return (): void => target.removeEventListener("storage", changed);
}
