import { type HttpFetch, TelemetryClient, type TelemetryEnv, type TelemetryOsType } from "@doriface/telemetry";
import type { StorageLike } from "../storage/guarded.ts";
import {
  sha256Hex,
  StorageInstallIdStore,
  StoragePreferencesStore,
  StorageTelemetryQueue,
  TELEMETRY_PREFERENCES_KEY,
} from "./browser-stores.ts";
import type { TelemetryBackend } from "./consent.ts";

const FLUSH_DELAY_MS = 2_000;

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
  const client = new TelemetryClient({
    surface: options.surface,
    serviceVersion: options.serviceVersion,
    osType: options.osType,
    hostArch: "other",
    sdkLanguage: "webjs",
    env: options.env,
    featureEnabled: options.featureEnabled,
    installIdStore: new StorageInstallIdStore(options.storage),
    queue: new StorageTelemetryQueue(options.storage),
    preferencesStore: new StoragePreferencesStore(options.storage),
    hashInstallId: sha256Hex,
    fetch: options.fetch,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    client,
    desktop: false,
    initial: client.status(),
    status: async () => client.status(),
    setPreferences: async (preferences) => ({ status: client.updatePreferences(preferences) }),
    forget: async () => ({ result: await client.forget(), hostForgotten: false }),
    async track(eventName, attributes) {
      if (client.track(eventName, attributes).kind !== "queued") return false;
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
