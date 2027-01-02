import { messageOf } from "@doriface/protocol";
import type { HostIdentity } from "@doriface/crypto";
import {
  type CreateSocket,
  ed25519Signer,
  type RelayProofs,
  LinkClosedError,
  type SessionLink,
  type SessionRefusal,
  type TrafficClass,
  Uplink,
  type UplinkState,
} from "@doriface/relay-client";
import type { MeshRelaySessions, MeshUplink } from "@doriface/protocol";
import type { PairingSlotRegistrar } from "../pairing-slots.ts";
import { logCreditStalls } from "./credit-stall-log.ts";

export interface HostUplinkOptions {
  readonly relayUrl: string;
  readonly identity: HostIdentity;
  readonly log: (line: string) => void;
  readonly createSocket?: CreateSocket | undefined;
  /** This host's relay passes (contract v1.6): the uplink asks for passes and presents proofs. */
  readonly proofs?: RelayProofs | undefined;
  readonly traffic?: TrafficClass | undefined;
}

export interface UplinkHandlers {
  readonly onSession: (session: SessionLink) => void;
  /** The relay took this uplink's challenge answer; it holds no pairing slot for this host yet. */
  readonly onConnected: () => void;
  /** The uplink closed and will reconnect. */
  readonly onDropped?: () => void;
  /** The uplink stopped for good with a final close (4409); it will not reconnect. */
  readonly onFinalClose?: () => void;
  /** {@link HostUplink.status} changed: mesh status publishes it, so the other members' view and this host's agree. */
  readonly onStatus?: () => void;
}

const FINAL_REASONS: Readonly<Record<number, string>> = {
  4409: "another doriface-host with this identity took over the uplink",
};

/**
 * A close as the log shows it: the code, and the relay's reason beside it when it gave one (`4408: idle`), which tells
 * an idle timeout from a relay that ran too far ahead of this host. The reason is the relay's text, so only its
 * printable ASCII reaches the log.
 */
const printable = (text: string): string => text.replaceAll(/[^\x20-\x7e]/g, "?");
const closeOf = (code: number, reason: string): string =>
  reason === "" ? String(code) : `${code}: ${printable(reason)}`;

/** Why a final close ends the uplink: the known meaning of its code, else the relay's own text. */
const finalReason = ({ code, reason }: { readonly code: number; readonly reason: string }): string =>
  FINAL_REASONS[code] ?? (reason === "" ? "gave up" : printable(reason));

/** The redial's wait as the log states it: "now" when there is none, in ms under a second, else in whole seconds. */
export function reconnectingWait(retryInMs: number): string {
  if (retryInMs === 0) return "reconnecting now";
  return retryInMs < 1000 ? `reconnecting in ${retryInMs} ms` : `reconnecting in ${Math.ceil(retryInMs / 1000)} s`;
}

/**
 * How long the uplink gathers outgoing mux frames into one BATCH (contract v1.13, `?batch=1`). Each session's output
 * coalescer already leaves the first echo of a keystroke at 0 ms, so this adds at most 8 ms to it, still under one
 * 60 Hz frame, while the flushes of every session that land within it reach the relay as one WebSocket message.
 */
export const UPLINK_BATCH_WINDOW_MS = 8;

/** The uplink state a {@link MeshUplink} stands for, for a watch that starts after the uplink did. */
const NOW: Readonly<Record<MeshUplink["state"], UplinkState["state"]>> = {
  up: "answered",
  reconnecting: "connecting",
  stopped: "stopped",
  unknown: "connecting",
};

const REFUSALS: Readonly<Record<SessionRefusal["reason"], string>> = {
  pending_cap: "8 sessions were already waiting for the host's answer (the relay should not have opened it)",
  active_cap: "32 sessions were already active",
};

/** The host's authenticated uplink to the relay; it also registers typed-code pairing slots over that uplink. */
export class HostUplink implements PairingSlotRegistrar {
  readonly #options: HostUplinkOptions;
  #uplink: Uplink | undefined;
  #releasing: Promise<void> = Promise.resolve();
  #status: MeshUplink = { state: "reconnecting", since: new Date().toISOString(), reason: null };
  readonly #watchers = new Set<(phase: UplinkState["state"]) => void>();

  constructor(options: HostUplinkOptions) {
    this.#options = options;
  }

  /**
   * Calls `listener` with the state the uplink is in now, then with each state it enters: only its name, never a code,
   * reason or address. Answers the stop.
   */
  watch(listener: (phase: UplinkState["state"]) => void): () => void {
    this.#watchers.add(listener);
    listener(NOW[this.#status.state]);
    return () => this.#watchers.delete(listener);
  }

  /** Whether the relay holds this host's uplink now, which is whether the other members can reach it (#2378). */
  get status(): MeshUplink {
    return this.#status;
  }

  /** The relay sessions active on the uplink now, by who they serve (#3488); none before it starts. */
  get sessions(): MeshRelaySessions {
    return this.#uplink?.sessionCounts() ?? { devices: 0, peers: 0, other: 0 };
  }

  async start(handlers: UplinkHandlers): Promise<void> {
    const { relayUrl, identity, createSocket, proofs, traffic, log } = this.#options;
    // One line per kind of refusal and uplink connection: a relay that floods OPENs cannot flood the log as well.
    let told = new Set<SessionRefusal["reason"]>();
    this.#uplink = await Uplink.start({
      relayUrl,
      signer: ed25519Signer(identity.sign.secretKey),
      onSession: (session) => {
        session.onClose(() => logCreditStalls(session, log));
        handlers.onSession(session);
      },
      batch: true,
      batchWindowMs: UPLINK_BATCH_WINDOW_MS,
      onUnsignedPairSlot: (slot) =>
        log(
          `relay: the relay refused the signed pairing slot ${slot}, so it went unsigned; clients from v1.9 refuse a typed code until the relay is updated (#22)`,
        ),
      onRefused: ({ sessionId, reason }) => {
        if (told.has(reason)) return;
        told.add(reason);
        log(`relay: refused session ${sessionId} with 4429: ${REFUSALS[reason]}`);
      },
      onEvicted: (sessionId) =>
        log(`relay: closed mesh session ${sessionId} with 4429: 32 sessions were active and a device needed one`),
      onState: (state) => {
        if (state.state === "answered") told = new Set();
        this.#report(state);
        if (this.#track(state)) handlers.onStatus?.();
        for (const watcher of this.#watchers) watcher(state.state);
        if (state.state === "answered") handlers.onConnected();
        if (state.state === "waiting") handlers.onDropped?.();
        if (state.state === "stopped" && state.code !== 1000) handlers.onFinalClose?.();
      },
      ...(createSocket === undefined ? {} : { createSocket }),
      ...(proofs === undefined ? {} : { proofs }),
      ...(traffic === undefined ? {} : { traffic }),
    });
  }

  async register(slot: string, noiseStaticPub: Uint8Array, expiresAt: number): Promise<"registered" | "collision"> {
    const uplink = this.#uplink;
    if (uplink === undefined) throw new LinkClosedError("the relay uplink has not started");
    return (await uplink.registerPairSlot(slot, noiseStaticPub, expiresAt)) === "taken" ? "collision" : "registered";
  }

  release(): void {
    const uplink = this.#uplink;
    if (uplink === undefined) return;
    this.#releasing = uplink.clearPairSlot().catch((error: unknown) => {
      const why = messageOf(error);
      this.#options.log(`relay: could not release the pairing slot: ${why}`);
    });
  }

  /** Waits for a slot release in flight, so the relay frees the slot before the uplink closes. */
  async stop(): Promise<void> {
    await this.#releasing;
    this.#uplink?.stop();
  }

  /** Moves {@link status} along with the uplink; true when it changed. A redial keeps the time the uplink went down. */
  #track(state: UplinkState): boolean {
    const now = new Date().toISOString();
    const was = this.#status;
    switch (state.state) {
      case "connecting":
        return false;
      case "answered":
        this.#status = { state: "up", since: now, reason: null };
        return true;
      case "waiting": {
        const reason = closeOf(state.code, state.reason);
        if (was.state === "reconnecting" && was.reason === reason) return false;
        this.#status = { state: "reconnecting", since: was.state === "up" ? now : was.since, reason };
        return true;
      }
      case "stopped":
        if (state.code === 1000) return false;
        this.#status = {
          state: "stopped",
          since: now,
          reason: `${state.code}: ${finalReason(state)}`,
        };
        return true;
    }
  }

  #report(state: UplinkState): void {
    const { log, relayUrl } = this.#options;
    switch (state.state) {
      case "connecting":
        if (state.attempt === 0) log(`relay: connecting to ${relayUrl}`);
        return;
      case "answered":
        return log(`relay: connected to ${relayUrl}`);
      case "waiting":
        return log(`relay: uplink closed (${closeOf(state.code, state.reason)}); ${reconnectingWait(state.retryInMs)}`);
      case "stopped":
        if (state.code !== 1000)
          log(`relay: uplink stopped (${closeOf(state.code, state.reason)}): ${finalReason(state)}`);
        return;
    }
  }
}
