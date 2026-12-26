import { bridgeMethod } from "./bridge.ts";

/** The desktop app's update channel (#1969), mirrored from apps/desktop/src/shared/update.ts. */
export type UpdateChannel = "stable" | "beta";

/** What the desktop app's updater is doing, as the shell reports it. */
export type DesktopUpdateStatus =
  | { readonly state: "idle" | "checking" | "current" }
  | { readonly state: "downloading"; readonly version: string; readonly percent: number }
  | { readonly state: "ready"; readonly version: string }
  | { readonly state: "failed"; readonly reason: string; readonly message: string };

export interface UpdateSetting {
  channel(): Promise<UpdateChannel | null>;
  /** Resolves false when the shell did not keep it. */
  setChannel(channel: UpdateChannel): Promise<boolean>;
  check(): Promise<void>;
  /** The status now, then every change, until the answered function is called. */
  onStatus(listener: (status: DesktopUpdateStatus | null) => void): () => void;
}

/** A step of a staged update the shell tells the page about, mirrored from apps/desktop/src/shared/update.ts. */
export type DesktopUpdateNotice =
  | { readonly kind: "ready"; readonly version: string; readonly automatic: boolean }
  | { readonly kind: "restarting"; readonly version: string; readonly seconds: number }
  | { readonly kind: "postponed" | "installed"; readonly version: string }
  /** `asked`: by Restart to update or by a quit, `why` when that is known; absent, the app had tried on its own. */
  | { readonly kind: "not-installed"; readonly version: string; readonly asked: boolean; readonly why?: string }
  | { readonly kind: "refused"; readonly version: string; readonly message: string }
  | {
      readonly kind: "no-space";
      readonly version: string;
      readonly needsMb: number;
      readonly freeMb: number;
      readonly drive: string | null;
    };

function asNotice(value: unknown): DesktopUpdateNotice | null {
  if (typeof value !== "object" || value === null) return null;
  const field = (name: string): unknown => Reflect.get(value, name);
  const [kind, version, message] = [field("kind"), field("version"), field("message")];
  if (typeof version !== "string") return null;
  if (kind === "refused") return typeof message === "string" ? { kind, version, message } : null;
  if (kind === "no-space") {
    const [needsMb, freeMb] = [field("needsMb"), field("freeMb")];
    const drive = typeof field("drive") === "string" ? String(field("drive")) : null;
    return typeof needsMb === "number" && typeof freeMb === "number" ? { kind, version, needsMb, freeMb, drive } : null;
  }
  if (kind === "ready") return { kind, version, automatic: field("automatic") === true };
  if (kind === "restarting") return { kind, version, seconds: Number(field("seconds")) || 0 };
  if (kind === "not-installed") {
    const why = field("why");
    return { kind, version, asked: field("asked") === true, ...(typeof why === "string" ? { why } : {}) };
  }
  if (kind === "postponed" || kind === "installed") return { kind, version };
  return null;
}

/** Install updates automatically: the shell's saved switch, and changing it. */
export interface AutoInstallSetting {
  read(): Promise<boolean>;
  /** Resolves false when the shell did not keep it. */
  set(enabled: boolean): Promise<boolean>;
}

/** The shell's Install updates automatically, or null outside the desktop app or in a build without an updater. */
export function desktopAutoInstallSetting(scope: object = globalThis): AutoInstallSetting | null {
  const read = bridgeMethod("autoInstallUpdates", scope);
  const set = bridgeMethod("setAutoInstallUpdates", scope);
  if (read === null || set === null) return null;
  return {
    read: async () => (await read()) === true,
    set: async (enabled) => (await set(enabled)) === true,
  };
}

/** Calls `listener` with each update notice the shell sends until the answered function is called. */
export function onDesktopUpdateNotice(
  listener: (notice: DesktopUpdateNotice) => void,
  scope: object = globalThis,
): () => void {
  const stop: unknown = bridgeMethod(
    "onUpdateNotice",
    scope,
  )?.((value: unknown) => {
    const notice = asNotice(value);
    if (notice !== null) listener(notice);
  });
  return typeof stop === "function" ? () => void stop() : () => undefined;
}

const asChannel = (value: unknown): UpdateChannel | null => (value === "stable" || value === "beta" ? value : null);

function asStatus(value: unknown): DesktopUpdateStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const field = (name: string): unknown => Reflect.get(value, name);
  const state = field("state");
  const version = field("version");
  const message = field("message");
  if (state === "idle" || state === "checking" || state === "current") return { state };
  if (state === "downloading" && typeof version === "string") {
    return { state, version, percent: Number(field("percent")) || 0 };
  }
  if (state === "ready" && typeof version === "string") return { state, version };
  if (state === "failed" && typeof message === "string") return { state, reason: String(field("reason")), message };
  return null;
}

/** The shell's update channel and status, or null outside the desktop app or in a build without an updater. */
export function desktopUpdateSetting(scope: object = globalThis): UpdateSetting | null {
  const channel = bridgeMethod("updateChannel", scope);
  const setChannel = bridgeMethod("setUpdateChannel", scope);
  const check = bridgeMethod("checkForUpdates", scope);
  const onStatus = bridgeMethod("onUpdateStatus", scope);
  if (channel === null || setChannel === null || check === null || onStatus === null) return null;
  return {
    channel: async () => asChannel(await channel()),
    setChannel: async (next) => (await setChannel(next)) === true,
    check: async () => void (await check()),
    onStatus: (listener) => {
      const stop: unknown = onStatus((status: unknown) => listener(asStatus(status)));
      // A shell from before #1982 answers nothing to stop.
      return typeof stop === "function" ? () => void stop() : () => undefined;
    },
  };
}
