import { isSameOrigin } from "../config/origin.ts";
import { isUpdateChannel, type UpdateChannel, type UpdateNotice, type UpdateStatus } from "../shared/update.ts";
import type { IpcSender } from "./ipc-handlers.ts";

/** The update channel and status (#1969); undefined members mean a build with no updater (a checkout). */
export interface UpdateDeps {
  readonly origin: string;
  readonly status: () => UpdateStatus | null;
  readonly channel: () => UpdateChannel | null;
  /** Keeps the channel for later launches and points the updater at it. */
  readonly setChannel: (channel: UpdateChannel) => boolean;
  readonly check: () => void;
  /** Install updates automatically, or null in a build with no updater (also when absent). */
  readonly autoInstall?: () => boolean | null;
  /** Keeps the switch for later launches and starts or stops a waiting install; false with no updater or absent. */
  readonly setAutoInstall?: (enabled: boolean) => boolean;
  /** The waiting update notice, handed over once; null when absent. */
  readonly takeNotice?: () => UpdateNotice | null;
}

export interface UpdateHandlers {
  status(event: IpcSender): UpdateStatus | null;
  channel(event: IpcSender): UpdateChannel | null;
  setChannel(event: IpcSender, candidate: unknown): boolean;
  check(event: IpcSender): void;
  autoInstall(event: IpcSender): boolean | null;
  setAutoInstall(event: IpcSender, candidate: unknown): boolean;
  takeNotice(event: IpcSender): UpdateNotice | null;
}

function assertAppFrame(event: IpcSender, origin: string): void {
  const url = event.senderFrame?.url ?? "";
  if (!isSameOrigin(url, origin)) throw new Error(`refused IPC from ${url === "" ? "a detached frame" : url}`);
}

/** Every handler refuses senders outside the app origin before doing anything, as ipc-handlers.ts does. */
export function updateHandlers(deps: UpdateDeps): UpdateHandlers {
  return {
    status(event) {
      assertAppFrame(event, deps.origin);
      return deps.status();
    },
    channel(event) {
      assertAppFrame(event, deps.origin);
      return deps.channel();
    },
    setChannel(event, candidate) {
      assertAppFrame(event, deps.origin);
      return isUpdateChannel(candidate) && deps.setChannel(candidate);
    },
    check(event) {
      assertAppFrame(event, deps.origin);
      deps.check();
    },
    autoInstall(event) {
      assertAppFrame(event, deps.origin);
      return deps.autoInstall?.() ?? null;
    },
    setAutoInstall(event, candidate) {
      assertAppFrame(event, deps.origin);
      return typeof candidate === "boolean" && (deps.setAutoInstall?.(candidate) ?? false);
    },
    takeNotice(event) {
      assertAppFrame(event, deps.origin);
      return deps.takeNotice?.() ?? null;
    },
  };
}
