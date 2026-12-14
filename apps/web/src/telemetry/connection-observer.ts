import type { TelemetryAttributes } from "@doriface/telemetry";
import { hostFailureKind } from "../connection/host-failure.ts";
import type { ConnectionState } from "../connection/store.ts";
import {
  clampAttemptCount,
  clampDurationSeconds,
  clampLatencyMs,
  type CloseCategory,
  closeCategoryOf,
  sessionTransportOf,
} from "./event-mapping.ts";

export type TrackEvent = (eventName: string, attributes: TelemetryAttributes) => void;

/** What the observer cannot read from the connection's state alone. */
export interface ConnectionFacts {
  /** This install held no connection when the app started, so it had opened no session before; unknown when absent. */
  readonly freshInstall?: boolean | undefined;
  /** Whether the person pressed Retry since this was last asked; asking forgets it. */
  readonly takeManualRetry?: (() => boolean) | undefined;
  /** A session opened that is not a reconnect of one before it (`omo.sessions_count`). */
  readonly sessionOpened?: (() => void) | undefined;
  /** Whether usage analytics is allowed; `subscribe` fires on each consent change. */
  readonly consent?: { readonly allowed: () => boolean; subscribe(listener: () => void): () => void } | undefined;
}

/**
 * Observes a connection store's phase transitions and emits the closed-schema session events
 * (`omo.doriterm_session_connected`, `omo.doriterm_session_closed`, `omo.doriterm_session_reconnected`,
 * `omo.doriterm_connect_failed`) without ever recording host IDs, URLs, hostnames, or raw error text.
 *
 * An attempt that never opened is a `connect_failed`. One failure streak (from the first failed attempt to the next open
 * or fresh start) reports its first failure, each failure right after the person pressed Retry, and the failure that
 * ends retrying, so a host asleep for a day is a few events rather than one per back-off step.
 */
export function observeConnectionTelemetry(
  store: { readonly state: ConnectionState; subscribe(listener: () => void): () => void },
  emit: TrackEvent,
  nowMs: () => number = () => Date.now(),
  facts: ConnectionFacts = {},
): () => void {
  let previous: ConnectionState = store.state;
  let hadOpen = previous.phase === "open";
  let openedAt: number | null = previous.phase === "open" ? nowMs() : null;
  let disconnectedAt: number | null = null;
  let reconnectAttempts = 0;
  let lastTransport = previous.phase === "open" ? sessionTransportOf(previous.path) : "relay";
  let streak = 0;
  let streakManual = false;
  /** The outage under way began while consent held: its attempts and recovery time may be reported. */
  let outageSeen = true;
  let allowed = facts.consent?.allowed();

  const firstEver = (): boolean | undefined =>
    facts.freshInstall === undefined ? undefined : facts.freshInstall && !hadOpen;

  const closed = (category: CloseCategory): void => {
    const durationS = openedAt === null ? undefined : clampDurationSeconds((nowMs() - openedAt) / 1_000);
    openedAt = null;
    disconnectedAt = nowMs();
    emit("omo.doriterm_session_closed", {
      "omo.close_category": category,
      "omo.transport": lastTransport,
      ...(durationS === undefined ? {} : { "omo.duration_s": durationS }),
    });
  };

  const reconnected = (outcome: "success" | "failed", transport: string): void => {
    if (!outageSeen) return;
    const recoveryMs = disconnectedAt === null ? undefined : clampLatencyMs(nowMs() - disconnectedAt);
    emit("omo.doriterm_session_reconnected", {
      "omo.attempt_count": clampAttemptCount(reconnectAttempts),
      "omo.outcome": outcome,
      "omo.transport": transport,
      ...(recoveryMs === undefined ? {} : { "omo.recovery_ms": recoveryMs }),
    });
  };

  const failedAttempt = (error: Error, final: boolean): void => {
    streak += 1;
    const manual = facts.takeManualRetry?.() === true;
    streakManual ||= manual;
    if (streak > 1 && !manual && !final) return;
    const first = firstEver();
    emit("omo.doriterm_connect_failed", {
      "omo.failure": hostFailureKind(error),
      "omo.attempt": clampAttemptCount(streak),
      "omo.final": final,
      "omo.manual_retry": streakManual,
      ...(first === undefined ? {} : { "omo.is_first_connect": first }),
    });
  };

  /**
   * Consent turned on or off: a session, an outage or a failure streak under way began on the other side of it, so
   * its length, recovery time and attempts are not reported; what happens from here on is.
   */
  const consentChanged = (): void => {
    const now = facts.consent?.allowed();
    if (now === allowed) return;
    allowed = now;
    openedAt = null;
    disconnectedAt = null;
    reconnectAttempts = 0;
    outageSeen = store.state.phase === "open";
    streak = 0;
    streakManual = false;
  };
  const stopConsent = facts.consent?.subscribe(consentChanged);

  const stopStore = store.subscribe(() => {
    const next = store.state;
    if (next === previous) return;
    if (next.phase === "connecting") {
      if (hadOpen) reconnectAttempts = Math.max(reconnectAttempts, next.attempt + 1);
      // A first attempt is a fresh start (new settings, another machine): any streak before it is over.
      if (next.attempt === 0 && previous.phase !== "connecting") {
        streak = 0;
        streakManual = false;
      }
      // An open link goes straight to a new attempt only when this client started over (new settings, another machine).
      if (previous.phase === "open") closed("client_closed");
    } else if (next.phase === "open" && previous.phase !== "open") {
      const transport = sessionTransportOf(next.path);
      lastTransport = transport;
      const latency = clampLatencyMs(next.connectMs);
      const first = firstEver();
      emit("omo.doriterm_session_connected", {
        "omo.is_reconnect": hadOpen,
        "omo.transport": transport,
        "omo.resumed": false,
        ...(latency === undefined ? {} : { "omo.latency_ms": latency }),
        ...(next.kex === undefined ? {} : { "omo.kex": next.kex }),
        ...(first === undefined ? {} : { "omo.is_first_session": first }),
      });
      if (hadOpen) reconnected("success", transport);
      else facts.sessionOpened?.();
      hadOpen = true;
      openedAt = nowMs();
      disconnectedAt = null;
      outageSeen = true;
      reconnectAttempts = 0;
      streak = 0;
      streakManual = false;
    } else if (next.phase === "failed") {
      if (previous.phase === "open") closed(closeCategoryOf(next.drop?.code, next.drop?.byClient));
      if (previous.phase === "connecting") failedAttempt(next.error, next.retryInMs === null);
      if (next.retryInMs === null && hadOpen && previous.phase !== "failed") {
        reconnected("failed", lastTransport);
        disconnectedAt = null;
        reconnectAttempts = 0;
      }
    }
    previous = next;
  });
  return () => {
    stopStore();
    stopConsent?.();
  };
}

/**
 * A session carried on over a new socket (contract v1.11) rather than opened anew: the store's state never leaves
 * `open`, so the resume itself says so.
 */
export function sessionResumedAttributes(path: "relay" | "direct" | "loopback"): TelemetryAttributes {
  return { "omo.is_reconnect": true, "omo.resumed": true, "omo.transport": sessionTransportOf(path) };
}
