import { HcCoreMismatchError, type HcCoreMismatch, HcHandshakeTimeoutError, HcTimeoutError } from "@doriface/client";
import { CloseCode } from "@doriface/crypto";
import { AttemptTimeoutError } from "./attempt-budget.ts";
import { DeviceNotPairedError, LoopbackTokenError } from "./connect.ts";
import { LoopbackAddressError } from "./loopback-address.ts";

const BY_CODE: Readonly<Record<number, string>> = {
  4400: "The secure connection to your host failed. If the host was set up again, pair this device again.",
  4403: "Your host's identity was refused. Restart doriface-host on it.",
  4404: "Your host isn't connected right now. Check that its computer is awake and doriface-host is running.",
  4408: "Your host didn't answer in time. It may be busy or on a slow network.",
  4429: "There were too many attempts in a short time. Wait a minute.",
};

const FALLBACK = "Your host isn't answering. Check that its computer is on and doriface-host is running.";

/** A core this client cannot use: which side to update, and how (#651). */
function coreMismatch(mismatch: HcCoreMismatch): string {
  switch (mismatch.kind) {
    case "core-too-old":
      return `Your host's herdr-core is ${mismatch.version}, and Doriterm needs ${mismatch.need} or newer. Run doriface-host --install-hc on that computer.`;
    case "core-older":
      return `Your host's herdr-core is too old for Doriterm, which needs ${mismatch.need} or newer. Run doriface-host --install-hc on that computer.`;
    case "core-missing":
      return `Your host's herdr-core is missing ${mismatch.methods.join(", ")}, which Doriterm needs. Run doriface-host --install-hc on that computer.`;
    case "core-newer":
      return "Your host's herdr-core is newer than this Doriterm understands. Update Doriterm.";
  }
}

/** Why this device cannot reach its host, in plain words: the close code decides, never the transport's message. */
export function hostFailure(error: Error): string {
  if (
    error instanceof DeviceNotPairedError ||
    error instanceof LoopbackAddressError ||
    error instanceof LoopbackTokenError
  )
    return error.message;
  if (error instanceof HcCoreMismatchError) return coreMismatch(error.mismatch);
  const code = "code" in error && typeof error.code === "number" ? error.code : undefined;
  return (code === undefined ? undefined : BY_CODE[code]) ?? FALLBACK;
}

/**
 * A failure a retry cannot fix: the host does not know this device, the address is not on this computer, this
 * computer's host turned the token down, or its core has to be updated on one side or the other (#462, #515, #651,
 * #2003). None of them is helped by dialing again.
 */
export function isFinal(error: Error): boolean {
  return (
    error instanceof DeviceNotPairedError ||
    error instanceof LoopbackAddressError ||
    error instanceof LoopbackTokenError ||
    error instanceof HcCoreMismatchError
  );
}

/** The WebSocket close code `error` (or the first cause it wraps) carries; undefined when no socket said why it closed. */
export function closeCodeOf(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  if ("code" in error && typeof error.code === "number") return error.code;
  return "cause" in error ? closeCodeOf(error.cause) : undefined;
}

/** Why an attempt to reach the host never opened, as a closed class: the kind of failure, never its words. */
export type HostFailureKind =
  | "host_offline"
  | "device_not_paired"
  | "local_token"
  | "relay_auth"
  | "crypto"
  | "rate_limited"
  | "resume_refused"
  | "timeout"
  | "network"
  | "other";

const KIND_BY_CODE: Readonly<Record<number, HostFailureKind>> = {
  [CloseCode.CryptoFailure]: "crypto",
  [CloseCode.UnknownDevice]: "device_not_paired",
  [CloseCode.RelayAuthFailed]: "relay_auth",
  [CloseCode.HostOffline]: "host_offline",
  [CloseCode.IdleTimeout]: "timeout",
  [CloseCode.ResumeRefused]: "resume_refused",
  [CloseCode.RateLimited]: "rate_limited",
};

/**
 * The class of `error`, as `hostFailure` reads it: the error's type first, then the close code it (or its cause) carries.
 * A socket that closed with a transport code (below 4000) or none at all is the network; an app code this list does not
 * name is `other`.
 */
export function hostFailureKind(error: Error): HostFailureKind {
  if (error instanceof DeviceNotPairedError) return "device_not_paired";
  if (error instanceof LoopbackTokenError) return "local_token";
  if (
    error instanceof AttemptTimeoutError ||
    error instanceof HcHandshakeTimeoutError ||
    error instanceof HcTimeoutError
  )
    return "timeout";
  if (error instanceof LoopbackAddressError || error instanceof HcCoreMismatchError) return "other";
  const code = closeCodeOf(error);
  if (code === undefined || code < 4000) return "network";
  return KIND_BY_CODE[code] ?? "other";
}

/**
 * Whether `error` (or its wrapped cause, e.g. `ResumeAbandonedError`) means the host has no live uplink on the relay
 * (4404 HostOffline). Used to drop retries to a single socket (`bestOf: 1`) and back off unselected offline peers.
 */
export function isHostOffline(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && error.code === CloseCode.HostOffline) return true;
  if ("cause" in error && error.cause !== undefined) return isHostOffline(error.cause);
  return false;
}
