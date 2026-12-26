import { TelemetryClient, type TelemetryClientOptions } from "./client.ts";
import { type DiskQueueOptions, DiskTelemetryQueue } from "./node/disk-queue.ts";
import { FileInstallIdStore, sha256Hex } from "./node/install-id-file.ts";
import { FilePreferencesStore } from "./node/preferences-file.ts";
import { detectHostArch, detectOsType } from "./node/resource.ts";
import type { InstallIdStore, TelemetryEnv, TelemetrySurface } from "./types.ts";

export { DiskTelemetryQueue, type DiskQueueOptions } from "./node/disk-queue.ts";
export {
  CRASH_ID_FILENAME,
  FileInstallIdStore,
  INSTALL_ID_FILENAME,
  sha256Hex,
  TELEMETRY_SUBDIR,
} from "./node/install-id-file.ts";
export { FilePreferencesStore, PREFERENCES_FILENAME } from "./node/preferences-file.ts";
export { detectHostArch, detectOsType } from "./node/resource.ts";

export interface NodeTelemetryClientOptions {
  readonly stateDir: string;
  readonly surface: TelemetrySurface;
  readonly serviceVersion: string;
  readonly env?: TelemetryEnv | undefined;
  readonly crashIdStore?: InstallIdStore | undefined;
  readonly endpoint?: string | undefined;
  readonly featureEnabled?: boolean | undefined;
  readonly ingestKey?: string | undefined;
  readonly queueOptions?: DiskQueueOptions | undefined;
  readonly fetch?: TelemetryClientOptions["fetch"];
  readonly sleep?: TelemetryClientOptions["sleep"];
  readonly random?: TelemetryClientOptions["random"];
  readonly now?: TelemetryClientOptions["now"];
  readonly timeoutMs?: number | undefined;
}

export interface NodeTelemetryBundle {
  readonly client: TelemetryClient;
  readonly installIdStore: FileInstallIdStore;
  readonly queue: DiskTelemetryQueue;
  readonly preferencesStore: FilePreferencesStore;
}

export function createNodeTelemetryClient(options: NodeTelemetryClientOptions): NodeTelemetryBundle {
  const installIdStore = new FileInstallIdStore(options.stateDir);
  const queue = new DiskTelemetryQueue(options.stateDir, options.queueOptions);
  const preferencesStore = new FilePreferencesStore(options.stateDir);
  const client = new TelemetryClient({
    surface: options.surface,
    serviceVersion: options.serviceVersion,
    osType: detectOsType(),
    hostArch: detectHostArch(),
    env: options.env ?? process.env,
    installIdStore,
    ...(options.crashIdStore === undefined ? {} : { crashIdStore: options.crashIdStore }),
    queue,
    preferencesStore,
    hashInstallId: sha256Hex,
    endpoint: options.endpoint,
    featureEnabled: options.featureEnabled,
    ingestKey: options.ingestKey,
    fetch: options.fetch,
    sleep: options.sleep,
    random: options.random,
    now: options.now,
    timeoutMs: options.timeoutMs,
  });
  return { client, installIdStore, queue, preferencesStore };
}
