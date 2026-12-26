import { CloseCode } from "@doriface/relay-client";
import { TELEMETRY_SCHEMA } from "@doriface/telemetry-schema";

/**
 * Maps app facts (close codes, connection paths, durations, build versions) onto the closed values of
 * `@doriface/telemetry-schema`. The schema itself lives only in that package; the shared SDK validates every event
 * against it before anything is queued.
 */

const versionPattern = new RegExp(TELEMETRY_SCHEMA.resource["service.version"]?.pattern ?? "^$", "u");
const pairingErrorCodes = TELEMETRY_SCHEMA.events["omo.doriterm_pairing_attempted"]?.["omo.error_code"]?.values ?? [];

/**
 * Normalizes a build version to the schema's `service.version` pattern, never leaking arbitrary text. The pattern has no
 * form for a web deploy's X.Y.Z-dev (#4697), which counts under the release it follows, as it did before that label.
 */
export function safeServiceVersion(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/^v/, "").replace(/-dev$/, "");
  return versionPattern.test(trimmed) ? trimmed : "0.0.0";
}

/** Maps a relay WebSocket close code to the pairing outcome and error code (never raw error text). */
export function pairErrorFromCloseCode(closeCode: number | undefined): {
  readonly outcome: string;
  readonly errorCode: string;
} {
  switch (closeCode) {
    case CloseCode.CryptoFailure:
      return { outcome: "invalid_code", errorCode: "4400" };
    case CloseCode.UnknownDevice:
      return { outcome: "refused", errorCode: "4401" };
    case CloseCode.HostOffline:
      return { outcome: "network_error", errorCode: "network" };
    case CloseCode.PairSlotUnknown:
      return { outcome: "expired", errorCode: "4408" };
    case CloseCode.RateLimited:
      return { outcome: "refused", errorCode: "other" };
    case undefined:
      return { outcome: "network_error", errorCode: "network" };
    default: {
      const text = String(closeCode);
      return { outcome: "other", errorCode: pairingErrorCodes.includes(text) ? text : "other" };
    }
  }
}

/** Maps a close code to the `omo.doriterm_mesh_action` outcome. */
export function meshOutcomeFromCloseCode(closeCode: number | undefined): string {
  switch (closeCode) {
    case CloseCode.UnknownDevice:
    case CloseCode.CryptoFailure:
      return "refused";
    case CloseCode.PairSlotUnknown:
      return "expired";
    case CloseCode.HostOffline:
    case undefined:
      return "network_error";
    default:
      return "other";
  }
}

export type CloseCategory =
  | "normal"
  | "client_closed"
  | "host_offline"
  | "uplink_replaced"
  | "backpressure"
  | "auth_refused"
  | "timeout"
  | "network_error"
  | "other";

/**
 * Maps how a live session ended to `omo.close_category`: a close this client made itself, else the socket's close code.
 * No code at all (the network went, a socket died without a close frame) is a network error.
 */
export function closeCategoryOf(code: number | undefined, byClient = false): CloseCategory {
  if (byClient) return "client_closed";
  switch (code) {
    case CloseCode.Normal:
      return "normal";
    case CloseCode.HostOffline:
      return "host_offline";
    case CloseCode.UplinkReplaced:
      return "uplink_replaced";
    case CloseCode.CryptoFailure:
    case CloseCode.UnknownDevice:
    case CloseCode.RelayAuthFailed:
      return "auth_refused";
    case CloseCode.IdleTimeout:
      return "timeout";
    case CloseCode.MessageTooBig:
      return "backpressure";
    case undefined:
      return "network_error";
    default:
      return "other";
  }
}

/** Maps a connection path (`relay | direct | loopback`) to the session transport (`relay | direct | local`). */
export function sessionTransportOf(path: "relay" | "direct" | "loopback"): "relay" | "direct" | "local" {
  return path === "loopback" ? "local" : path;
}

/** Clamps a duration in milliseconds to the schema's integer range `0..600000`. */
export function clampLatencyMs(ms: number | undefined): number | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
  return Math.min(600_000, Math.round(ms));
}

/** Clamps a session duration in seconds to the schema's integer range `0..8640000`. */
export function clampDurationSeconds(seconds: number | undefined): number | undefined {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(8_640_000, Math.round(seconds));
}

/** Clamps a machine count (paired hosts, mesh members) to the schema's integer range `0..1000`. */
export function clampCount(count: number | undefined): number | undefined {
  if (count === undefined || !Number.isFinite(count)) return undefined;
  return Math.min(1_000, Math.max(0, Math.round(count)));
}

/** Clamps a reconnect attempt count to the schema's integer range `1..1000`. */
export function clampAttemptCount(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt < 1) return 1;
  return Math.min(1_000, Math.round(attempt));
}
