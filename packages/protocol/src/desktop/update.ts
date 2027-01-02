/** The desktop app's update channel and what its updater is doing, as the main process tells the page (#1969). */

export const UPDATE_CHANNELS = ["stable", "beta"] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

export const isUpdateChannel = (value: unknown): value is UpdateChannel =>
  UPDATE_CHANNELS.some((channel) => channel === value);

/** Why an update did not arrive, each with its own line in Settings rather than only a log entry. */
export type UpdateFailure = "check" | "download" | "stalled" | "below-floor" | "skipped";

export type UpdateStatus =
  | { readonly state: "idle" }
  | { readonly state: "checking" }
  | { readonly state: "current" }
  | { readonly state: "downloading"; readonly version: string; readonly percent: number }
  | { readonly state: "ready"; readonly version: string }
  | { readonly state: "failed"; readonly reason: UpdateFailure; readonly message: string };

/**
 * A step of a staged update the page shows as a toast: it is ready (and installs on its own after time away, or on the
 * next quit), the app restarts into it in `seconds` unless someone comes back, someone came back first or a newer release
 * takes its place, the last launch's install did or did not take (`asked`: the one Restart to update or a quit began,
 * `why` when it is known), the installer refused it just now, with its reason, or it did not fit on the disk since the
 * last launch.
 */
export type UpdateNotice =
  | { readonly kind: "ready"; readonly version: string; readonly automatic: boolean }
  | { readonly kind: "restarting"; readonly version: string; readonly seconds: number }
  | { readonly kind: "postponed"; readonly version: string }
  | { readonly kind: "installed"; readonly version: string }
  | { readonly kind: "not-installed"; readonly version: string; readonly asked?: true; readonly why?: string }
  | { readonly kind: "refused"; readonly version: string; readonly message: string }
  | {
      readonly kind: "no-space";
      readonly version: string;
      readonly needsMb: number;
      readonly freeMb: number;
      /** Such as `C:`; null when the installer named none. */
      readonly drive: string | null;
    };

/** The updater's part of the shell. */
export interface UpdateBridge {
  /** What the updater is doing now, then every change, until the answered function is called; null outside a packaged app. */
  onUpdateStatus(listener: (status: UpdateStatus | null) => void): () => void;
  /** The update channel, and choosing one; resolves false when the choice was not kept. */
  updateChannel(): Promise<UpdateChannel | null>;
  setUpdateChannel(channel: UpdateChannel): Promise<boolean>;
  /** Checks for an update now; the answer arrives as a status. */
  checkForUpdates(): Promise<void>;
  /** Whether a staged update restarts the app on its own after time away; null in a build without an updater. */
  autoInstallUpdates(): Promise<boolean | null>;
  /** Turns Install updates automatically on or off for this and every later launch; resolves false when refused. */
  setAutoInstallUpdates(enabled: boolean): Promise<boolean>;
  /** Calls `listener` with each update notice, at once with one already waiting, until the answered function is called. */
  onUpdateNotice(listener: (notice: UpdateNotice) => void): () => void;
}

export function isUpdateNotice(value: unknown): value is UpdateNotice {
  if (typeof value !== "object" || value === null) return false;
  const field = (name: string): unknown => Reflect.get(value, name);
  if (typeof field("version") !== "string") return false;
  switch (field("kind")) {
    case "ready":
      return typeof field("automatic") === "boolean";
    case "restarting":
      return typeof field("seconds") === "number";
    case "refused":
      return typeof field("message") === "string";
    case "no-space":
      return (
        typeof field("needsMb") === "number" &&
        typeof field("freeMb") === "number" &&
        (field("drive") === null || typeof field("drive") === "string")
      );
    case "not-installed":
      return field("why") === undefined || typeof field("why") === "string";
    case "postponed":
    case "installed":
      return true;
    default:
      return false;
  }
}

const STATES = new Set(["idle", "checking", "current", "downloading", "ready", "failed"]);
const REASONS = new Set(["check", "download", "stalled", "below-floor", "skipped"]);

export function isUpdateStatus(value: unknown): value is UpdateStatus {
  if (typeof value !== "object" || value === null) return false;
  const field = (name: string): unknown => Reflect.get(value, name);
  const state = field("state");
  if (typeof state !== "string" || !STATES.has(state)) return false;
  if (state === "downloading") return typeof field("version") === "string" && typeof field("percent") === "number";
  if (state === "ready") return typeof field("version") === "string";
  if (state === "failed") return REASONS.has(String(field("reason"))) && typeof field("message") === "string";
  return true;
}
