import { DEFAULT_HTTP_TIMEOUT_MS, type HttpFetch, requestForget } from "./http-transport.ts";
import type { ClientForgetResult, InstallIdStore, PreferencesStore } from "./types.ts";

export interface ForgetOptions {
  readonly rotate?: boolean | undefined;
  readonly localOnly?: boolean | undefined;
  readonly endpoint?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface ExecuteForgetContext {
  readonly endpoint: string;
  readonly installIdStore: InstallIdStore;
  /** Local only: removed even when the collector request fails. */
  readonly crashIdStore?: InstallIdStore | undefined;
  readonly preferencesStore: PreferencesStore;
  readonly purgeQueue: () => number;
  readonly fetch: HttpFetch;
  readonly timeoutMs?: number | undefined;
  readonly now: () => number;
}

/**
 * Purges queued unsent events immediately, sends `POST /v1/forget` when an `install_id` exists, and removes or
 * rotates the local `install_id` only after remote acceptance (or explicit `localOnly: true`).
 */
export async function executeForget(
  ctx: ExecuteForgetContext,
  options: ForgetOptions = {},
): Promise<ClientForgetResult> {
  // The crash id is local only, so it goes before the network: a failed erasure must not keep it.
  ctx.crashIdStore?.remove();
  const purgedQueueCount = ctx.purgeQueue();
  const existingId = ctx.installIdStore.read();

  const optOut = (): void => {
    const current = ctx.preferencesStore.read();
    ctx.preferencesStore.write({
      ...current,
      consent: current.consent === "unset" ? "declined" : current.consent,
      analyticsEnabled: false,
      updatedAt: new Date(ctx.now()).toISOString(),
    });
  };

  if (existingId === undefined) {
    if (options.rotate !== true) optOut();
    return { kind: "forgotten", hadInstallId: false, purgedQueueCount, remoteScheduled: false, localAction: "none" };
  }

  let deadlineDays: number | undefined;
  let remoteScheduled = false;
  if (options.localOnly !== true) {
    const remote = await requestForget({
      endpoint: options.endpoint ?? ctx.endpoint,
      installId: existingId,
      fetch: ctx.fetch,
      timeoutMs: ctx.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS,
      signal: options.signal,
    });
    if (remote.kind !== "scheduled") {
      return { kind: "remote_failed", hadInstallId: true, purgedQueueCount, remoteOutcome: remote };
    }
    remoteScheduled = true;
    deadlineDays = remote.deadlineDays;
  }

  if (options.rotate === true) {
    ctx.installIdStore.rotate();
    return {
      kind: "forgotten",
      hadInstallId: true,
      purgedQueueCount,
      remoteScheduled,
      deadlineDays,
      localAction: "rotated",
    };
  }
  ctx.installIdStore.remove();
  optOut();
  return {
    kind: "forgotten",
    hadInstallId: true,
    purgedQueueCount,
    remoteScheduled,
    deadlineDays,
    localAction: "deleted",
  };
}
