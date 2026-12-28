import type { Signed, View } from "@doriface/mesh";
import {
  base64urlEncode,
  CloseCode,
  type HostIdentity,
  PAIRING_TTL_MS,
  type SecureLink,
  SessionKind,
} from "@doriface/crypto";
import type { PlanPolicy } from "@doriface/policy";
import { PairingStore } from "../state/pairing.ts";
import type { CreateSocket, RelayProofs, TrafficClass } from "@doriface/relay-client";
import { parseTarget } from "../connect/target.ts";
import type { LiveSessions } from "../e2ee/sessions.ts";
import type { PairingSlots } from "../pairing-slots.ts";
import type { MeshStore, OwnCard } from "../state/mesh.ts";
import type { UnaskedPass } from "../state/first-device.ts";
import type { PendingPairing } from "../state/pairing.ts";
import { DEFAULT_SCOPES, type Scope } from "../state/scopes.ts";
import { type HcCore, type HcCoreOptions, hcCoreReader } from "./hc-core.ts";
import { NOT_ASKED, type Readiness } from "./format-readiness.ts";
import { serveJoin } from "./invite.ts";
import { alreadyJoined, joinMesh, meshLeaveCommand } from "./join-dial.ts";
import { INVITER_EXPECTS, MeshLines } from "./lines.ts";
import type { CounterFloor } from "./merge.ts";
import { PendingJoins } from "./pending-joins.ts";
import { DeviceStore } from "../state/devices.ts";
import { byDeadline, JoinRefused, ROSTER_EXPECTS } from "@doriface/mesh/join";
import { serveRoster, type RosterDeps } from "./roster.ts";
import { REMOVED_READING, removedKey } from "./roster-removal.ts";
import { sweepRoster } from "./roster-admits.ts";
import { finishJoin, JoinResumes } from "./join-resumes.ts";
import { LocalOnlyError } from "./local-only.ts";
import { spendMeshOffer } from "../e2ee/accept.ts";
import type { RelayUsage } from "../relay/relay-usage.ts";
import { type HostEvents, meshMemberCount, recordMeshAction } from "../telemetry/host-events.ts";

/** What a device offer pairs, and why its owner is not asked first, when they are not. */
export interface DeviceOffer {
  readonly agent?: boolean | undefined;
  readonly ttlMs?: number | undefined;
  readonly mcp?: readonly Scope[] | undefined;
  readonly unasked?: UnaskedPass | undefined;
}

export interface HostMeshOptions {
  readonly stateDir: string;
  readonly identity: HostIdentity;
  readonly mesh: MeshStore;
  readonly slots: PairingSlots;
  readonly sessions: LiveSessions;
  /** The plan this host runs under: a join is refused while the mesh already fills the plan's `machines` limit. */
  readonly policy: PlanPolicy;
  /** Whether every member reads the format a client admission is written in; see `MeshHooks.formatReady`. */
  readonly formatReady?: ((records?: readonly Signed[], view?: View) => Readiness) | undefined;
  readonly hc: HcCoreOptions;
  readonly relay: {
    readonly url: string | undefined;
    readonly createSocket?: CreateSocket | undefined;
    readonly proofs?: RelayProofs | undefined;
    readonly traffic?: TrafficClass | undefined;
    /** `--local-only`: every offer and join is refused, instead of handing out or dialing a default relay. */
    readonly localOnly?: boolean | undefined;
    readonly usage?: Pick<RelayUsage, "metered"> | undefined;
  };
  /**
   * The sync layer (section 5, PR 5): receives every authorized mesh session that is not a join, and the session a
   * join ran on once the join is over. It owns the session from then on. Without one, the session stays open and idle.
   */
  readonly sync?: ((session: SecureLink) => void) | undefined;
  /** Announces committed membership records without adopting a client's stream for machine sync. */
  readonly changed?: (() => void) | undefined;
  /** The highest claim a peer's `hello` holds on this host's counter (section 10.1): a join's admit waits for it. */
  readonly floor: () => CounterFloor | undefined;
  /** Records each join this host runs and each one it serves: the first admission founds its mesh. */
  readonly events?: HostEvents | undefined;
  readonly log: (line: string) => void;
}

export interface MeshJoined {
  readonly meshId: string;
  readonly hostId: string;
  readonly withdrewOffer: boolean;
  /** This host was in that mesh before the request, which changed nothing. */
  readonly already?: true;
  /** The host's own command that leaves that mesh, sent with `already` so the app can show it (#5262). */
  readonly leave?: string;
}

export interface MeshJoinRequest {
  readonly target: string;
  readonly fingerprint: string | undefined;
  readonly name: string | undefined;
  readonly relay: string | undefined;
  readonly yes: boolean;
  readonly ask?: boolean | undefined;
}

/**
 * The running host's side of joining (section 4): it opens mesh offers, serves the joins they admit, holds the
 * pending joins until the inviting member decides, and runs a `mesh join` itself so the session it opens can stay up
 * as a sync session.
 */
export class HostMesh {
  readonly pending = new PendingJoins();
  readonly resumes = new JoinResumes();
  readonly #options: HostMeshOptions;
  readonly #core: () => Promise<HcCore>;
  /** Removed keys reading their removal now: each holds one roster session at a time (#1493). */
  readonly #removedReads = new Set<string>();
  #offerExpiresAt: number;

  constructor(options: HostMeshOptions) {
    this.#options = options;
    this.#core = hcCoreReader(options.hc);
    this.pending.onAdmitted(() => this.sweepRoster());
    const offer = new PairingStore(options.stateDir).read();
    this.#offerExpiresAt = offer?.mesh === true ? offer.expiresAt : 0;
  }

  /** Whether a removed member's key already holds its one roster session; the handshake refuses another. */
  removedRosterHeld(key: string): boolean {
    return this.#removedReads.has(key);
  }

  resumeKey(key: string): boolean {
    return this.pending.list().some(({ nonce }) => this.resumes.get(nonce, key) !== undefined);
  }

  roster(secure: SecureLink): void {
    const key = base64urlEncode(secure.remoteStatic);
    if (this.resumeKey(key) && this.#options.mesh.authorizeIndex()?.client(key) === undefined) {
      const lines = new MeshLines(secure, ["resume"]);
      void byDeadline(lines.next(), Date.now() + PAIRING_TTL_MS, "Ask for a new invite")
        .then((line) => {
          if (line.t !== "resume") throw new JoinRefused("Ask for a new invite");
          return this.#resume(lines, key, line.nonce);
        })
        .catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          this.#options.log(`mesh: close code=4401 source=join-resume: ${reason}`);
          lines.refuse(CloseCode.UnknownDevice, reason);
        });
      return;
    }
    // A removed member's session is never live: it reads its removal and is closed by serveRoster (design 10.3). The
    // plan's session limit does not count it, so each removed key holds one at a time, freed when it closes (#1493).
    if (removedKey(this.#options.mesh.authorizeIndex(), key)) {
      // Two handshakes can pass the gate in acceptE2ee before either session arrives here: the later one is closed.
      if (this.#removedReads.has(key)) return secure.close(CloseCode.RateLimited, REMOVED_READING);
      this.#removedReads.add(key);
      secure.onClose(() => this.#removedReads.delete(key));
    } else if (!this.#options.sessions.add(secure)) return;
    void serveRoster(new MeshLines(secure, ROSTER_EXPECTS), secure.remoteStatic, this.#rosterDeps()).catch(
      (error: unknown) =>
        this.#options.log(`mesh: roster refused: ${error instanceof Error ? error.message : String(error)}`),
    );
  }

  async #resume(lines: MeshLines, key: string, nonce: string): Promise<void> {
    const pending = this.resumes.get(nonce, key);
    if (pending === undefined) throw new JoinRefused("Ask for a new invite");
    await finishJoin(lines, pending, this.pending);
    this.#options.mesh.recordClientSession(key);
    lines.close(1000, "the join is complete");
  }

  sweepRoster(): void {
    sweepRoster(this.#rosterDeps());
    this.#options.sessions.closeRevoked();
  }

  #rosterDeps(): RosterDeps {
    const { stateDir, identity, mesh, policy, floor, log } = this.#options;
    return {
      stateDir,
      identity,
      mesh,
      policy,
      floor,
      log,
      devices: new DeviceStore(stateDir),
      formatReady: (records, view) => this.#options.formatReady?.(records, view) ?? NOT_ASKED,
      changed: this.#options.changed,
      resume: (lines, key, nonce) => this.#resume(lines, key, nonce),
    };
  }

  /**
   * Opens a mesh offer (replacing any pending offer, whose pending joins expire with it); with a `pass`, its machine may be
   * admitted without asking for as long as the offer lives. `check` throws when the offer pending by then must stay.
   */
  async pair(pass?: UnaskedPass, ttlMs?: number, scope?: string, check?: () => void): Promise<PendingPairing> {
    if (ttlMs !== undefined && (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > PAIRING_TTL_MS))
      throw new Error(`mesh invite ttl must be between 1 and ${PAIRING_TTL_MS} milliseconds`);
    if (scope !== undefined && (scope.length === 0 || scope.length > 128))
      throw new Error("mesh invite scope must be 1 to 128 characters");
    this.#refuseLocalOnly();
    const unreadable = this.#options.mesh.unreadable();
    if (unreadable !== undefined) throw new JoinRefused(unreadable);
    const offer = await this.#options.slots.open(true, false, ttlMs, scope, () => {
      check?.();
      this.pending.expireAll();
      this.resumes.clear();
    });
    this.#offerExpiresAt = offer.expiresAt;
    this.pending.setAuto(pass, offer.expiresAt);
    return offer;
  }

  /**
   * Opens a device offer, which replaces any mesh offer: that offer's pending joins expire with it. An agent offer's
   * device waits for an owner's approval before it is stored (#2939), and opens MCP only. `mcp` says what a device paired for
   * MCP may do; an agent offer without it gives the default.
   */
  pairDevice({ agent = false, ttlMs, mcp, unasked }: DeviceOffer = {}): Promise<PendingPairing> {
    this.#refuseLocalOnly();
    this.pending.expireAll();
    // The device offer replaces the mesh offer, and an --auto window ends with the offer it was opened for (#2993).
    this.pending.setAuto();
    this.resumes.clear();
    return this.#options.slots.open(
      false,
      agent,
      ttlMs,
      undefined,
      undefined,
      mcp ?? (agent ? DEFAULT_SCOPES : undefined),
      unasked,
    );
  }

  /** A `mesh join` withdrew this host's mesh offer: its pending joins expire with it and its relay slot is released. */
  offerWithdrawn(): void {
    this.pending.expireAll();
    this.pending.setAuto();
    this.resumes.clear();
    this.#offerExpiresAt = 0;
    this.#options.slots.sync();
  }

  /** Serves a session on the mesh stream: a join on a mesh offer, or a member's sync session for the sync hook. */
  serve(secure: SecureLink): void {
    if (secure.kind === SessionKind.Session) return this.#options.sync?.(secure);
    const { identity, mesh, floor, log, policy, events } = this.#options;
    const founding = mesh.read() === undefined;
    const expiresAt = this.#offerExpiresAt > 0 ? this.#offerExpiresAt : Date.now() + PAIRING_TTL_MS;
    const deps = {
      identity,
      mesh,
      pending: this.pending,
      resumes: this.resumes,
      devices: new DeviceStore(this.#options.stateDir),
      handshakeHash: secure.handshakeHash,
      spend: () => spendMeshOffer(secure),
      own: () => this.#own(undefined),
      expiresAt,
      floor,
      policy,
      log,
      changed: this.#options.changed,
      ...(this.#options.formatReady === undefined ? {} : { formatReady: this.#options.formatReady }),
    };
    const members = (): number | undefined => meshMemberCount(mesh);
    const served = () => serveJoin(new MeshLines(secure, INVITER_EXPECTS), secure.remoteStatic, deps);
    recordMeshAction(events, "approve", served, members).then(
      (card) => {
        if (founding) events?.meshAction("create", "success", members());
        this.sweepRoster();
        if (card.kind === "client") return secure.close(1000, "the join is complete");
        return this.#keep(secure);
      },
      () => undefined,
    );
  }

  /** `mesh join` run by this host: refusals, the pairing handshake with the host key, the welcome, then it stays up. */
  async join(request: MeshJoinRequest, confirm?: (code: string) => Promise<boolean>): Promise<MeshJoined> {
    const { stateDir, identity, log } = this.#options;
    const already = alreadyJoined({ stateDir, identity, log, target: parseTarget(request.target) });
    if (already !== undefined)
      return { ...already, withdrewOffer: false, already: true, leave: meshLeaveCommand(stateDir) };
    const members = (): number | undefined => meshMemberCount(this.#options.mesh);
    return recordMeshAction(this.#options.events, "join", () => this.#join(request, confirm), members);
  }

  async #join(request: MeshJoinRequest, confirm?: (code: string) => Promise<boolean>): Promise<MeshJoined> {
    this.#refuseLocalOnly();
    const { stateDir, identity, relay, log } = this.#options;
    const own = await this.#own(request.name);
    const joined = await joinMesh({
      stateDir,
      identity,
      target: parseTarget(request.target),
      fingerprint: request.fingerprint,
      name: own.name,
      hcId: own.hcId,
      yes: request.yes,
      ask: request.ask === true,
      confirm: confirm ?? (async () => false),
      relayUrl: request.relay,
      // A host with no uplink (--no-relay) names none: a code is then looked up only on a relay the request names.
      defaultRelayUrl: relay.url,
      createSocket: relay.createSocket,
      proofs: relay.proofs,
      traffic: relay.traffic,
      usage: relay.usage,
      offerWithdrawn: () => this.offerWithdrawn(),
      log,
    });
    this.#keep(joined.secure);
    return { meshId: joined.meshId, hostId: joined.hostId, withdrewOffer: joined.withdrewOffer };
  }

  #refuseLocalOnly(): void {
    if (this.#options.relay.localOnly === true) throw new LocalOnlyError();
  }

  /** The session a join ran on stays open as a sync session, registered so a revoke closes it. */
  #keep(secure: SecureLink): void {
    if (!this.#options.sessions.add(secure)) return;
    this.#options.log("mesh: keeping the join's session for sync");
    this.#options.sync?.(secure);
  }

  async #own(name: string | undefined): Promise<OwnCard> {
    const core = await this.#core();
    return { name: name ?? core.name, hcId: core.id };
  }
}
